package server

import (
	"crypto/rand"
	"crypto/rsa"
	"crypto/sha256"
	"encoding/base64"
	"encoding/binary"
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"net/url"
	"path/filepath"
	"slices"
	"strings"
	"sync"
	"sync/atomic"
	"testing"
	"time"

	"github.com/golang-jwt/jwt/v5"
)

type oauthRewriteTransport struct {
	target *url.URL
	base   http.RoundTripper
}

func (rt *oauthRewriteTransport) RoundTrip(req *http.Request) (*http.Response, error) {
	clone := req.Clone(req.Context())
	origHost := clone.URL.Host
	origScheme := clone.URL.Scheme
	clone.Header.Set("X-Orig-Host", origHost)
	clone.Header.Set("X-Orig-Scheme", origScheme)
	clone.URL.Scheme = rt.target.Scheme
	clone.URL.Host = rt.target.Host
	clone.Host = rt.target.Host
	return rt.base.RoundTrip(clone)
}

func withMockOAuthHTTPClient(t *testing.T, srv *httptest.Server) {
	t.Helper()
	parsed, err := url.Parse(srv.URL)
	if err != nil {
		t.Fatalf("parse mock oauth server url failed: %v", err)
	}
	client := &http.Client{
		Timeout: 5 * time.Second,
		Transport: &oauthRewriteTransport{
			target: parsed,
			base:   srv.Client().Transport,
		},
	}
	origFactory := adminOAuthHTTPClientFactory
	adminOAuthHTTPClientFactory = func() *http.Client { return client }
	t.Cleanup(func() {
		adminOAuthHTTPClientFactory = origFactory
	})
}

func findResponseCookie(t *testing.T, rec *httptest.ResponseRecorder, name string) *http.Cookie {
	t.Helper()
	for _, c := range rec.Result().Cookies() {
		if c.Name == name {
			return c
		}
	}
	return nil
}

func decodeOAuthStatePayload(t *testing.T, raw string) sfAdminOAuthState {
	t.Helper()
	body, _, ok := strings.Cut(strings.TrimSpace(raw), ".")
	if !ok {
		t.Fatalf("malformed state cookie value: %q", raw)
	}
	data, err := base64.RawURLEncoding.DecodeString(body)
	if err != nil {
		t.Fatalf("decode state payload base64 failed: %v", err)
	}
	var payload sfAdminOAuthState
	if err := json.Unmarshal(data, &payload); err != nil {
		t.Fatalf("unmarshal state payload failed: %v", err)
	}
	return payload
}

func pkceS256Challenge(verifier string) string {
	sum := sha256.Sum256([]byte(verifier))
	return base64.RawURLEncoding.EncodeToString(sum[:])
}

func rsaPublicJWK(pub *rsa.PublicKey, kid string) map[string]any {
	var eBuf [8]byte
	binary.BigEndian.PutUint64(eBuf[:], uint64(pub.E))
	eBytes := eBuf[:]
	for len(eBytes) > 1 && eBytes[0] == 0 {
		eBytes = eBytes[1:]
	}
	return map[string]any{
		"kty": "RSA",
		"alg": "RS256",
		"use": "sig",
		"kid": kid,
		"n":   base64.RawURLEncoding.EncodeToString(pub.N.Bytes()),
		"e":   base64.RawURLEncoding.EncodeToString(eBytes),
	}
}

func signOIDCIDToken(t *testing.T, key *rsa.PrivateKey, kid string, claims jwt.MapClaims) string {
	t.Helper()
	tok := jwt.NewWithClaims(jwt.SigningMethodRS256, claims)
	tok.Header["kid"] = kid
	signed, err := tok.SignedString(key)
	if err != nil {
		t.Fatalf("sign oidc id_token failed: %v", err)
	}
	return signed
}

func TestOAuthGitHubFullFlowAndErrors(t *testing.T) {
	const jwtSecret = "oauth-test-jwt-secret"

	var (
		mu             sync.Mutex
		gotTokenForm   url.Values
		gotBearerToken string
		userResp       = `{"id":4242,"login":"AliceOps","email":"alice-public@example.com"}`
		emailsResp     = `[{"email":"unverified@corp.test","primary":true,"verified":false},{"email":"alice@corp.test","primary":false,"verified":true}]`
		emailsStatus   = http.StatusOK
		tokenStatus    = http.StatusOK
	)

	mockGitHub := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		origHost := r.Header.Get("X-Orig-Host")
		w.Header().Set("Content-Type", "application/json")
		switch {
		case origHost == "github.com" && r.URL.Path == "/login/oauth/access_token":
			if err := r.ParseForm(); err != nil {
				http.Error(w, "bad form", http.StatusBadRequest)
				return
			}
			mu.Lock()
			gotTokenForm = r.PostForm
			st := tokenStatus
			mu.Unlock()
			if st != http.StatusOK {
				http.Error(w, `{"error":"bad_verification_code"}`, st)
				return
			}
			_, _ = w.Write([]byte(`{"access_token":"gho_mock_access_token","token_type":"bearer","scope":"read:user,user:email"}`))
		case origHost == "api.github.com" && r.URL.Path == "/user":
			mu.Lock()
			gotBearerToken = r.Header.Get("Authorization")
			resp := userResp
			mu.Unlock()
			_, _ = w.Write([]byte(resp))
		case origHost == "api.github.com" && r.URL.Path == "/user/emails":
			mu.Lock()
			st := emailsStatus
			resp := emailsResp
			mu.Unlock()
			if st != http.StatusOK {
				http.Error(w, `{"message":"forbidden"}`, st)
				return
			}
			_, _ = w.Write([]byte(resp))
		default:
			http.Error(w, fmt.Sprintf("unexpected host=%s path=%s", origHost, r.URL.Path), http.StatusNotFound)
		}
	}))
	defer mockGitHub.Close()
	withMockOAuthHTTPClient(t, mockGitHub)

	newStore := func(gh OAuth2ProviderSettings) *Store {
		st := newTestStore(t)
		st.mu.Lock()
		st.settings.AdminPath = "/panel"
		st.settings.AdminAuth = AdminAuthSettings{
			PasswordLoginEnabled: true,
			GitHub:               gh,
		}
		st.mu.Unlock()
		return st
	}

	t.Run("start_pkce_state_cookie_and_callback_allow_by_verified_secondary_email", func(t *testing.T) {
		st := newStore(OAuth2ProviderSettings{
			Enabled:              true,
			ClientID:             "gh-client-1",
			ClientSecret:         "gh-secret-1",
			AllowedEmailDomains:  []string{"corp.test"},
			RequireVerifiedEmail: true,
		})
		startHandler := handleAdminOAuthStart(st, jwtSecret, true)
		cbHandler := handleAdminOAuthCallback(st, jwtSecret, true)

		startReq := httptest.NewRequest(http.MethodGet, "http://127.0.0.1/api/v1/login/oauth/start?provider=github&return_to=/sub/panel/servers?tab=1", nil)
		startReq.Host = "127.0.0.1"
		startReq.Header.Set("X-Forwarded-Proto", "https")
		startReq.Header.Set("X-Forwarded-Host", "monitor.example.com")
		startReq.Header.Set("X-Forwarded-Prefix", "/sub")
		startRec := httptest.NewRecorder()
		startHandler.ServeHTTP(startRec, startReq)

		if startRec.Code != http.StatusFound {
			t.Fatalf("start status=%d want=302 body=%s", startRec.Code, startRec.Body.String())
		}
		stateCookie := findResponseCookie(t, startRec, adminOAuthStateCookieName)
		if stateCookie == nil || stateCookie.Value == "" {
			t.Fatalf("expected signed state cookie %s", adminOAuthStateCookieName)
		}
		if !stateCookie.HttpOnly || !stateCookie.Secure || stateCookie.SameSite != http.SameSiteLaxMode || stateCookie.Path != "/sub" {
			t.Fatalf("unexpected state cookie flags: %+v", stateCookie)
		}
		statePayload := decodeOAuthStatePayload(t, stateCookie.Value)
		if statePayload.Provider != "github" || statePayload.State == "" || statePayload.CodeVerifier == "" || statePayload.ReturnTo != "/panel/servers?tab=1" {
			t.Fatalf("unexpected state payload: %+v", statePayload)
		}

		loc, err := url.Parse(startRec.Header().Get("Location"))
		if err != nil {
			t.Fatalf("parse redirect location failed: %v", err)
		}
		q := loc.Query()
		if loc.Host != "github.com" || q.Get("client_id") != "gh-client-1" || q.Get("state") != statePayload.State {
			t.Fatalf("unexpected authorize URL: %s", loc.String())
		}
		if q.Get("code_challenge_method") != "S256" || q.Get("code_challenge") != pkceS256Challenge(statePayload.CodeVerifier) {
			t.Fatalf("PKCE challenge mismatch: method=%q challenge=%q", q.Get("code_challenge_method"), q.Get("code_challenge"))
		}
		if q.Get("redirect_uri") != "https://monitor.example.com/sub/api/v1/login/oauth/callback" {
			t.Fatalf("unexpected redirect_uri=%q", q.Get("redirect_uri"))
		}

		cbReq := httptest.NewRequest(http.MethodGet, "http://127.0.0.1/api/v1/login/oauth/callback?code=auth-code-123&state="+url.QueryEscape(statePayload.State), nil)
		cbReq.Host = "127.0.0.1"
		cbReq.Header.Set("X-Forwarded-Proto", "https")
		cbReq.Header.Set("X-Forwarded-Host", "monitor.example.com")
		cbReq.Header.Set("X-Forwarded-Prefix", "/sub")
		cbReq.AddCookie(&http.Cookie{Name: adminOAuthStateCookieName, Value: stateCookie.Value})
		cbRec := httptest.NewRecorder()
		cbHandler.ServeHTTP(cbRec, cbReq)

		if cbRec.Code != http.StatusFound {
			t.Fatalf("callback status=%d want=302 body=%s", cbRec.Code, cbRec.Body.String())
		}
		if got := cbRec.Header().Get("Location"); got != "/sub/panel/servers?tab=1" {
			t.Fatalf("callback redirect=%q want=/sub/panel/servers?tab=1", got)
		}

		clearedState := findResponseCookie(t, cbRec, adminOAuthStateCookieName)
		if clearedState == nil || clearedState.MaxAge != -1 {
			t.Fatalf("expected oauth state cookie cleared with MaxAge=-1, got %+v", clearedState)
		}
		sessionCookie := findResponseCookie(t, cbRec, adminSessionCookieName)
		if sessionCookie == nil || sessionCookie.Value == "" {
			t.Fatalf("expected admin session cookie set")
		}
		authReq := httptest.NewRequest(http.MethodGet, "https://monitor.example.com/api/v1/admin/settings", nil)
		authReq.AddCookie(&http.Cookie{Name: adminSessionCookieName, Value: sessionCookie.Value})
		if err := validateAdminJWT(st, jwtSecret, authReq); err != nil {
			t.Fatalf("issued session cookie failed JWT validation: %v", err)
		}

		mu.Lock()
		form := gotTokenForm
		bearer := gotBearerToken
		mu.Unlock()
		if form.Get("code") != "auth-code-123" || form.Get("code_verifier") != statePayload.CodeVerifier {
			t.Fatalf("token exchange missing PKCE verifier or code: %v", form)
		}
		if bearer != "Bearer gho_mock_access_token" {
			t.Fatalf("expected Bearer token sent to GitHub API, got %q", bearer)
		}
	})

	t.Run("allow_by_login_even_when_user_emails_endpoint_fails", func(t *testing.T) {
		mu.Lock()
		emailsStatus = http.StatusForbidden
		mu.Unlock()
		defer func() {
			mu.Lock()
			emailsStatus = http.StatusOK
			mu.Unlock()
		}()

		st := newStore(OAuth2ProviderSettings{
			Enabled:       true,
			ClientID:      "gh-client-2",
			ClientSecret:  "gh-secret-2",
			AllowedLogins: []string{"aliceops"},
		})
		startRec := httptest.NewRecorder()
		handleAdminOAuthStart(st, jwtSecret, false).ServeHTTP(startRec, httptest.NewRequest(http.MethodGet, "http://example.com/api/v1/login/oauth/start?provider=github&return_to=//evil.com", nil))
		stateCookie := findResponseCookie(t, startRec, adminOAuthStateCookieName)
		statePayload := decodeOAuthStatePayload(t, stateCookie.Value)
		if statePayload.ReturnTo != "/panel" {
			t.Fatalf("open redirect return_to should sanitize to /panel, got %q", statePayload.ReturnTo)
		}

		cbReq := httptest.NewRequest(http.MethodGet, "http://example.com/api/v1/login/oauth/callback?code=ok&state="+url.QueryEscape(statePayload.State), nil)
		cbReq.AddCookie(&http.Cookie{Name: adminOAuthStateCookieName, Value: stateCookie.Value})
		cbRec := httptest.NewRecorder()
		handleAdminOAuthCallback(st, jwtSecret, false).ServeHTTP(cbRec, cbReq)
		if cbRec.Code != http.StatusFound || cbRec.Header().Get("Location") != "/panel" {
			t.Fatalf("expected 302 to /panel, got status=%d loc=%q body=%s", cbRec.Code, cbRec.Header().Get("Location"), cbRec.Body.String())
		}
	})

	t.Run("callback_error_paths_and_unauthorized_identity", func(t *testing.T) {
		st := newStore(OAuth2ProviderSettings{
			Enabled:       true,
			ClientID:      "gh-client-3",
			ClientSecret:  "gh-secret-3",
			AllowedLogins: []string{"someone-else"},
		})
		startH := handleAdminOAuthStart(st, jwtSecret, false)
		cbH := handleAdminOAuthCallback(st, jwtSecret, false)

		// Non-GET rejected with 405.
		postRec := httptest.NewRecorder()
		startH.ServeHTTP(postRec, httptest.NewRequest(http.MethodPost, "http://example.com/api/v1/login/oauth/start?provider=github", nil))
		if postRec.Code != http.StatusMethodNotAllowed {
			t.Fatalf("POST start status=%d want=405", postRec.Code)
		}

		// Unknown provider rejected with 400.
		badProvRec := httptest.NewRecorder()
		startH.ServeHTTP(badProvRec, httptest.NewRequest(http.MethodGet, "http://example.com/api/v1/login/oauth/start?provider=unknown", nil))
		if badProvRec.Code != http.StatusBadRequest {
			t.Fatalf("unknown provider status=%d want=400", badProvRec.Code)
		}

		mintState := func() (*http.Cookie, sfAdminOAuthState) {
			rec := httptest.NewRecorder()
			req := httptest.NewRequest(http.MethodGet, "http://example.com/api/v1/login/oauth/start?provider=github", nil)
			req.RemoteAddr = "198.51.100.10:1234"
			startH.ServeHTTP(rec, req)
			c := findResponseCookie(t, rec, adminOAuthStateCookieName)
			return c, decodeOAuthStatePayload(t, c.Value)
		}

		// State mismatch -> 401.
		c1, _ := mintState()
		r1 := httptest.NewRequest(http.MethodGet, "http://example.com/api/v1/login/oauth/callback?code=x&state=wrong", nil)
		r1.AddCookie(&http.Cookie{Name: adminOAuthStateCookieName, Value: c1.Value})
		rec1 := httptest.NewRecorder()
		cbH.ServeHTTP(rec1, r1)
		if rec1.Code != http.StatusUnauthorized || !strings.Contains(rec1.Body.String(), "OAuth state mismatch") {
			t.Fatalf("state mismatch: code=%d body=%q", rec1.Code, rec1.Body.String())
		}

		// Provider error query -> 401.
		c2, p2 := mintState()
		r2 := httptest.NewRequest(http.MethodGet, "http://example.com/api/v1/login/oauth/callback?error=access_denied&state="+url.QueryEscape(p2.State), nil)
		r2.AddCookie(&http.Cookie{Name: adminOAuthStateCookieName, Value: c2.Value})
		rec2 := httptest.NewRecorder()
		cbH.ServeHTTP(rec2, r2)
		if rec2.Code != http.StatusUnauthorized || !strings.Contains(rec2.Body.String(), "OAuth provider rejected login") {
			t.Fatalf("provider error: code=%d body=%q", rec2.Code, rec2.Body.String())
		}

		// Missing code -> 400.
		c3, p3 := mintState()
		r3 := httptest.NewRequest(http.MethodGet, "http://example.com/api/v1/login/oauth/callback?state="+url.QueryEscape(p3.State), nil)
		r3.AddCookie(&http.Cookie{Name: adminOAuthStateCookieName, Value: c3.Value})
		rec3 := httptest.NewRecorder()
		cbH.ServeHTTP(rec3, r3)
		if rec3.Code != http.StatusBadRequest || !strings.Contains(rec3.Body.String(), "OAuth code missing") {
			t.Fatalf("missing code: code=%d body=%q", rec3.Code, rec3.Body.String())
		}

		// Identity not in allowlist -> 401, no session cookie.
		c4, p4 := mintState()
		r4 := httptest.NewRequest(http.MethodGet, "http://example.com/api/v1/login/oauth/callback?code=ok&state="+url.QueryEscape(p4.State), nil)
		r4.AddCookie(&http.Cookie{Name: adminOAuthStateCookieName, Value: c4.Value})
		rec4 := httptest.NewRecorder()
		cbH.ServeHTTP(rec4, r4)
		if rec4.Code != http.StatusUnauthorized || !strings.Contains(rec4.Body.String(), "OAuth identity not allowed") {
			t.Fatalf("disallowed identity: code=%d body=%q", rec4.Code, rec4.Body.String())
		}
		if findResponseCookie(t, rec4, adminSessionCookieName) != nil {
			t.Fatalf("must not issue admin session for disallowed identity")
		}

		// Exchange HTTP failure -> 401.
		mu.Lock()
		tokenStatus = http.StatusBadRequest
		mu.Unlock()
		c5, p5 := mintState()
		r5 := httptest.NewRequest(http.MethodGet, "http://example.com/api/v1/login/oauth/callback?code=bad&state="+url.QueryEscape(p5.State), nil)
		r5.AddCookie(&http.Cookie{Name: adminOAuthStateCookieName, Value: c5.Value})
		rec5 := httptest.NewRecorder()
		cbH.ServeHTTP(rec5, r5)
		mu.Lock()
		tokenStatus = http.StatusOK
		mu.Unlock()
		if rec5.Code != http.StatusUnauthorized || !strings.Contains(rec5.Body.String(), "OAuth exchange failed") {
			t.Fatalf("exchange failure: code=%d body=%q", rec5.Code, rec5.Body.String())
		}
	})
}

func TestOAuthOIDCFullFlowJWKSAndFailureModes(t *testing.T) {
	const (
		jwtSecret = "oidc-test-jwt-secret"
		issuerURL = "https://idp.example.test/tenant"
		clientID  = "cm-oidc-client"
		kid       = "rsa-key-1"
	)

	oidcProviderCache.Delete(issuerURL)
	oidcDiscoveryFailureCache.Delete(issuerURL)
	t.Cleanup(func() {
		oidcProviderCache.Delete(issuerURL)
		oidcDiscoveryFailureCache.Delete(issuerURL)
	})

	rsaKey, err := rsa.GenerateKey(rand.Reader, 2048)
	if err != nil {
		t.Fatalf("generate rsa key failed: %v", err)
	}
	wrongKey, err := rsa.GenerateKey(rand.Reader, 2048)
	if err != nil {
		t.Fatalf("generate wrong rsa key failed: %v", err)
	}

	var (
		mu             sync.Mutex
		nextSigningKey = rsaKey
		nextClaimsFn   func(nonce string) jwt.MapClaims
		omitIDToken    bool
		discoveryHits  atomic.Int32
		failDiscovery  atomic.Bool
		lastVerifier   string
		expectedNonce  string
	)

	mockOIDC := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		switch r.URL.Path {
		case "/tenant/.well-known/openid-configuration":
			discoveryHits.Add(1)
			if failDiscovery.Load() {
				http.Error(w, "upstream down", http.StatusBadGateway)
				return
			}
			_ = json.NewEncoder(w).Encode(map[string]any{
				"issuer":                                issuerURL,
				"authorization_endpoint":                issuerURL + "/authorize",
				"token_endpoint":                        issuerURL + "/token",
				"jwks_uri":                              issuerURL + "/jwks",
				"id_token_signing_alg_values_supported": []string{"RS256"},
			})
		case "/tenant/jwks":
			_ = json.NewEncoder(w).Encode(map[string]any{
				"keys": []any{rsaPublicJWK(&rsaKey.PublicKey, kid)},
			})
		case "/tenant/token":
			if err := r.ParseForm(); err != nil {
				http.Error(w, "bad form", http.StatusBadRequest)
				return
			}
			mu.Lock()
			lastVerifier = r.PostForm.Get("code_verifier")
			key := nextSigningKey
			claimsFn := nextClaimsFn
			omit := omitIDToken
			nonce := expectedNonce
			mu.Unlock()
			resp := map[string]any{
				"access_token": "oidc_access_tok",
				"token_type":   "Bearer",
				"expires_in":   3600,
			}
			if !omit {
				resp["id_token"] = signOIDCIDToken(t, key, kid, claimsFn(nonce))
			}
			_ = json.NewEncoder(w).Encode(resp)
		default:
			http.Error(w, "not found: "+r.URL.Path, http.StatusNotFound)
		}
	}))
	defer mockOIDC.Close()
	withMockOAuthHTTPClient(t, mockOIDC)

	newOIDCStore := func(cfg OIDCProviderSettings) *Store {
		st := newTestStore(t)
		st.mu.Lock()
		st.settings.AdminPath = "/admin"
		st.settings.AdminAuth = AdminAuthSettings{
			PasswordLoginEnabled: true,
			OIDC:                 cfg,
		}
		st.mu.Unlock()
		return st
	}

	t.Run("discovery_failure_cached_then_recovers", func(t *testing.T) {
		failIssuer := "https://fail-idp.example.test/tenant"
		oidcProviderCache.Delete(failIssuer)
		oidcDiscoveryFailureCache.Delete(failIssuer)
		t.Cleanup(func() {
			oidcProviderCache.Delete(failIssuer)
			oidcDiscoveryFailureCache.Delete(failIssuer)
		})

		failDiscovery.Store(true)
		defer failDiscovery.Store(false)
		hitsBefore := discoveryHits.Load()

		st := newOIDCStore(OIDCProviderSettings{
			Enabled:         true,
			IssuerURL:       failIssuer,
			ClientID:        clientID,
			ClientSecret:    "sec",
			AllowedSubjects: []string{"sub-1"},
		})
		startH := handleAdminOAuthStart(st, jwtSecret, false)
		rec1 := httptest.NewRecorder()
		startH.ServeHTTP(rec1, httptest.NewRequest(http.MethodGet, "http://example.com/api/v1/login/oauth/start?provider=oidc", nil))
		if rec1.Code != http.StatusBadRequest {
			t.Fatalf("expected 400 on failed discovery, got %d", rec1.Code)
		}
		hitsAfter1 := discoveryHits.Load()
		if hitsAfter1 != hitsBefore+1 {
			t.Fatalf("expected 1 discovery call, got %d", hitsAfter1-hitsBefore)
		}

		// Second call within 30s failure cache window must short-circuit without hitting discovery endpoint again.
		rec2 := httptest.NewRecorder()
		startH.ServeHTTP(rec2, httptest.NewRequest(http.MethodGet, "http://example.com/api/v1/login/oauth/start?provider=oidc", nil))
		if rec2.Code != http.StatusBadRequest {
			t.Fatalf("expected cached failure 400, got %d", rec2.Code)
		}
		if discoveryHits.Load() != hitsAfter1 {
			t.Fatalf("expected discovery failure cache hit without extra HTTP request")
		}
	})

	t.Run("full_oidc_pkce_nonce_jwks_success_and_session", func(t *testing.T) {
		st := newOIDCStore(OIDCProviderSettings{
			Enabled:              true,
			IssuerURL:            issuerURL,
			ClientID:             clientID,
			ClientSecret:         "oidc-secret",
			AllowedSubjects:      []string{"user-sub-1"},
			RequireVerifiedEmail: true,
		})
		startH := handleAdminOAuthStart(st, jwtSecret, false)
		cbH := handleAdminOAuthCallback(st, jwtSecret, false)

		startRec := httptest.NewRecorder()
		startH.ServeHTTP(startRec, httptest.NewRequest(http.MethodGet, "http://example.com/api/v1/login/oauth/start?provider=oidc&return_to=/admin/alerts", nil))
		if startRec.Code != http.StatusFound {
			t.Fatalf("oidc start status=%d body=%s", startRec.Code, startRec.Body.String())
		}
		stateCookie := findResponseCookie(t, startRec, adminOAuthStateCookieName)
		payload := decodeOAuthStatePayload(t, stateCookie.Value)
		if payload.Nonce == "" || payload.Provider != "oidc" {
			t.Fatalf("expected oidc state with nonce, got %+v", payload)
		}
		loc, _ := url.Parse(startRec.Header().Get("Location"))
		if loc.Query().Get("nonce") != payload.Nonce || loc.Query().Get("code_challenge") != pkceS256Challenge(payload.CodeVerifier) {
			t.Fatalf("authorize URL missing nonce or PKCE challenge: %s", loc.String())
		}

		mu.Lock()
		nextSigningKey = rsaKey
		omitIDToken = false
		expectedNonce = payload.Nonce
		nextClaimsFn = func(nonce string) jwt.MapClaims {
			return jwt.MapClaims{
				"iss":                issuerURL,
				"sub":                "user-sub-1",
				"aud":                clientID,
				"exp":                time.Now().Add(5 * time.Minute).Unix(),
				"iat":                time.Now().Unix(),
				"nonce":              nonce,
				"email":              "ops@example.test",
				"email_verified":     true,
				"preferred_username": "ops-admin",
			}
		}
		mu.Unlock()

		cbReq := httptest.NewRequest(http.MethodGet, "http://example.com/api/v1/login/oauth/callback?code=oidc-code&state="+url.QueryEscape(payload.State), nil)
		cbReq.AddCookie(&http.Cookie{Name: adminOAuthStateCookieName, Value: stateCookie.Value})
		cbRec := httptest.NewRecorder()
		cbH.ServeHTTP(cbRec, cbReq)

		if cbRec.Code != http.StatusFound || cbRec.Header().Get("Location") != "/admin/alerts" {
			t.Fatalf("oidc callback failed: code=%d loc=%q body=%s", cbRec.Code, cbRec.Header().Get("Location"), cbRec.Body.String())
		}
		mu.Lock()
		gotVer := lastVerifier
		mu.Unlock()
		if gotVer != payload.CodeVerifier {
			t.Fatalf("oidc PKCE verifier mismatch: got %q want %q", gotVer, payload.CodeVerifier)
		}
		sess := findResponseCookie(t, cbRec, adminSessionCookieName)
		if sess == nil || sess.Value == "" {
			t.Fatalf("expected session cookie after OIDC login")
		}
		checkReq := httptest.NewRequest(http.MethodGet, "http://example.com/api/v1/admin/settings", nil)
		checkReq.AddCookie(&http.Cookie{Name: adminSessionCookieName, Value: sess.Value})
		if err := validateAdminJWT(st, jwtSecret, checkReq); err != nil {
			t.Fatalf("OIDC admin session JWT invalid: %v", err)
		}
	})

	t.Run("oidc_rejects_nonce_mismatch_missing_id_token_bad_sig_and_unverified_domain", func(t *testing.T) {
		st := newOIDCStore(OIDCProviderSettings{
			Enabled:              true,
			IssuerURL:            issuerURL,
			ClientID:             clientID,
			ClientSecret:         "oidc-secret",
			AllowedEmailDomains:  []string{"trusted.test"},
			RequireVerifiedEmail: false,
		})
		startH := handleAdminOAuthStart(st, jwtSecret, false)
		cbH := handleAdminOAuthCallback(st, jwtSecret, false)

		runCase := func(name string, setup func(nonce string), wantCode int, wantSubstr string) {
			t.Helper()
			startRec := httptest.NewRecorder()
			startH.ServeHTTP(startRec, httptest.NewRequest(http.MethodGet, "http://example.com/api/v1/login/oauth/start?provider=oidc", nil))
			c := findResponseCookie(t, startRec, adminOAuthStateCookieName)
			p := decodeOAuthStatePayload(t, c.Value)
			setup(p.Nonce)

			cbReq := httptest.NewRequest(http.MethodGet, "http://example.com/api/v1/login/oauth/callback?code=c&state="+url.QueryEscape(p.State), nil)
			cbReq.AddCookie(&http.Cookie{Name: adminOAuthStateCookieName, Value: c.Value})
			cbRec := httptest.NewRecorder()
			cbH.ServeHTTP(cbRec, cbReq)
			if cbRec.Code != wantCode || !strings.Contains(cbRec.Body.String(), wantSubstr) {
				t.Fatalf("%s: got code=%d body=%q want code=%d substr=%q", name, cbRec.Code, cbRec.Body.String(), wantCode, wantSubstr)
			}
			if findResponseCookie(t, cbRec, adminSessionCookieName) != nil {
				t.Fatalf("%s: session cookie must not be set on failure", name)
			}
		}

		runCase("missing_id_token", func(nonce string) {
			mu.Lock()
			omitIDToken = true
			mu.Unlock()
		}, http.StatusUnauthorized, "OAuth identity rejected")

		runCase("wrong_nonce", func(nonce string) {
			mu.Lock()
			omitIDToken = false
			nextSigningKey = rsaKey
			expectedNonce = nonce
			nextClaimsFn = func(_ string) jwt.MapClaims {
				return jwt.MapClaims{
					"iss": issuerURL, "sub": "s1", "aud": clientID,
					"exp": time.Now().Add(time.Minute).Unix(), "iat": time.Now().Unix(),
					"nonce": "wrong-nonce", "email": "a@trusted.test", "email_verified": true,
				}
			}
			mu.Unlock()
		}, http.StatusUnauthorized, "OAuth identity rejected")

		runCase("untrusted_signing_key", func(nonce string) {
			mu.Lock()
			omitIDToken = false
			nextSigningKey = wrongKey
			expectedNonce = nonce
			nextClaimsFn = func(n string) jwt.MapClaims {
				return jwt.MapClaims{
					"iss": issuerURL, "sub": "s1", "aud": clientID,
					"exp": time.Now().Add(time.Minute).Unix(), "iat": time.Now().Unix(),
					"nonce": n, "email": "a@trusted.test", "email_verified": true,
				}
			}
			mu.Unlock()
		}, http.StatusUnauthorized, "OAuth identity rejected")

		runCase("unverified_email_rejected_on_domain_allowlist", func(nonce string) {
			mu.Lock()
			omitIDToken = false
			nextSigningKey = rsaKey
			expectedNonce = nonce
			nextClaimsFn = func(n string) jwt.MapClaims {
				return jwt.MapClaims{
					"iss": issuerURL, "sub": "s1", "aud": clientID,
					"exp": time.Now().Add(time.Minute).Unix(), "iat": time.Now().Unix(),
					"nonce": n, "email": "a@trusted.test", "email_verified": false,
				}
			}
			mu.Unlock()
		}, http.StatusUnauthorized, "OAuth identity not allowed")
	})
}

func TestOAuthTokenSaltRotationInvalidatesStateAndSessions(t *testing.T) {
	t.Parallel()
	const jwtSecret = "salt-rotation-secret"

	st := newTestStore(t)
	st.dataPath = filepath.Join(t.TempDir(), stateDBFileName)
	st.mu.Lock()
	st.settings.AdminAuth = AdminAuthSettings{
		PasswordLoginEnabled: true,
		GitHub: OAuth2ProviderSettings{
			Enabled:       true,
			ClientID:      "gh-cid",
			ClientSecret:  "gh-csec",
			AllowedLogins: []string{"alice"},
		},
	}
	st.mu.Unlock()

	// 1. Start OAuth flow -> capture signed state cookie under initial TokenSalt.
	startRec := httptest.NewRecorder()
	handleAdminOAuthStart(st, jwtSecret, false).ServeHTTP(startRec, httptest.NewRequest(http.MethodGet, "http://example.com/api/v1/login/oauth/start?provider=github", nil))
	if startRec.Code != http.StatusFound {
		t.Fatalf("start status=%d", startRec.Code)
	}
	stateCookie := findResponseCookie(t, startRec, adminOAuthStateCookieName)
	payload := decodeOAuthStatePayload(t, stateCookie.Value)

	// Verify state cookie is valid BEFORE rotation.
	checkStateReq := httptest.NewRequest(http.MethodGet, "http://example.com/api/v1/login/oauth/callback", nil)
	checkStateReq.AddCookie(&http.Cookie{Name: adminOAuthStateCookieName, Value: stateCookie.Value})
	if _, err := sfVerifyOAuthStateCookie(checkStateReq, jwtSecret, st.Credentials().TokenSalt); err != nil {
		t.Fatalf("expected state cookie valid before rotation, got %v", err)
	}

	// 2. Issue admin session cookie BEFORE rotation.
	sessRec := httptest.NewRecorder()
	exp, err := issueAdminSession(sessRec, httptest.NewRequest(http.MethodGet, "http://example.com/", nil), jwtSecret, st, false)
	if err != nil || exp <= time.Now().Unix() {
		t.Fatalf("issueAdminSession failed: exp=%d err=%v", exp, err)
	}
	sessCookie := findResponseCookie(t, sessRec, adminSessionCookieName)
	if sessCookie == nil || sessCookie.Value == "" {
		t.Fatalf("expected session cookie")
	}
	jwtReq := httptest.NewRequest(http.MethodGet, "http://example.com/api/v1/admin/settings", nil)
	jwtReq.AddCookie(&http.Cookie{Name: adminSessionCookieName, Value: sessCookie.Value})
	if err := validateAdminJWT(st, jwtSecret, jwtReq); err != nil {
		t.Fatalf("expected session valid before rotation, got %v", err)
	}

	// 3. Rotate TokenSalt!
	oldSalt := st.Credentials().TokenSalt
	if err := st.RotateAdminTokenSalt(); err != nil {
		t.Fatalf("RotateAdminTokenSalt failed: %v", err)
	}
	if st.Credentials().TokenSalt == oldSalt {
		t.Fatalf("expected TokenSalt to change")
	}

	// 4. Both in-flight state cookie AND issued session cookie MUST now be rejected.
	if _, err := sfVerifyOAuthStateCookie(checkStateReq, jwtSecret, st.Credentials().TokenSalt); err == nil {
		t.Fatalf("expected in-flight state cookie rejected after TokenSalt rotation")
	}
	cbReq := httptest.NewRequest(http.MethodGet, "http://example.com/api/v1/login/oauth/callback?code=abc&state="+url.QueryEscape(payload.State), nil)
	cbReq.AddCookie(&http.Cookie{Name: adminOAuthStateCookieName, Value: stateCookie.Value})
	cbRec := httptest.NewRecorder()
	handleAdminOAuthCallback(st, jwtSecret, false).ServeHTTP(cbRec, cbReq)
	if cbRec.Code != http.StatusUnauthorized || !strings.Contains(cbRec.Body.String(), "OAuth state invalid") {
		t.Fatalf("expected 401 OAuth state invalid after rotation, got %d %q", cbRec.Code, cbRec.Body.String())
	}
	if err := validateAdminJWT(st, jwtSecret, jwtReq); err == nil {
		t.Fatalf("expected admin session JWT rejected after TokenSalt rotation")
	}

	// 5. Also verify UpdateSettings modifying AdminAuth rotates TokenSalt automatically.
	salt2 := st.Credentials().TokenSalt
	nextAuth := st.Credentials().AdminAuth
	nextAuth.GitHub.AllowedLogins = []string{"alice", "bob"}
	if _, err := st.UpdateSettings(SettingsUpdate{AdminAuth: &nextAuth}); err != nil {
		t.Fatalf("UpdateSettings(AdminAuth) failed: %v", err)
	}
	if st.Credentials().TokenSalt == salt2 {
		t.Fatalf("expected AdminAuth change via UpdateSettings to rotate TokenSalt")
	}
}

func TestOAuthStateCookieValidationEdgeCases(t *testing.T) {
	t.Parallel()
	const secret, salt = "jwt-sec", "salt-1"

	makeSigned := func(p sfAdminOAuthState) string {
		raw, _ := json.Marshal(p)
		body := base64.RawURLEncoding.EncodeToString(raw)
		sig := base64.RawURLEncoding.EncodeToString(sfOAuthHMAC(secret, salt, body))
		return body + "." + sig
	}

	cases := []struct {
		name    string
		cookie  *http.Cookie
		wantErr string
	}{
		{name: "missing_cookie", cookie: nil, wantErr: "named cookie not present"},
		{name: "no_dot_separator", cookie: &http.Cookie{Name: adminOAuthStateCookieName, Value: "nodot"}, wantErr: "state malformed"},
		{name: "extra_dot", cookie: &http.Cookie{Name: adminOAuthStateCookieName, Value: "a.b.c"}, wantErr: "state malformed"},
		{name: "bad_sig_base64", cookie: &http.Cookie{Name: adminOAuthStateCookieName, Value: "abc.!!!"}, wantErr: "state signature invalid"},
		{name: "wrong_hmac", cookie: &http.Cookie{Name: adminOAuthStateCookieName, Value: "e30." + base64.RawURLEncoding.EncodeToString([]byte("wrong"))}, wantErr: "state signature invalid"},
		{
			name: "invalid_json_with_valid_sig",
			cookie: func() *http.Cookie {
				body := base64.RawURLEncoding.EncodeToString([]byte("{not-json"))
				sig := base64.RawURLEncoding.EncodeToString(sfOAuthHMAC(secret, salt, body))
				return &http.Cookie{Name: adminOAuthStateCookieName, Value: body + "." + sig}
			}(),
			wantErr: "state malformed",
		},
		{
			name: "expired_state",
			cookie: &http.Cookie{
				Name:  adminOAuthStateCookieName,
				Value: makeSigned(sfAdminOAuthState{Provider: "github", State: "s", ExpiresAt: time.Now().Add(-time.Second).Unix()}),
			},
			wantErr: "state expired",
		},
	}

	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			t.Parallel()
			req := httptest.NewRequest(http.MethodGet, "http://example.com/api/v1/login/oauth/callback", nil)
			if tc.cookie != nil {
				req.AddCookie(tc.cookie)
			}
			_, err := sfVerifyOAuthStateCookie(req, secret, salt)
			if err == nil || !strings.Contains(err.Error(), tc.wantErr) {
				t.Fatalf("got err=%v want substr %q", err, tc.wantErr)
			}
		})
	}

	// Nil store in issueAdminSession returns explicit error.
	if _, err := issueAdminSession(httptest.NewRecorder(), httptest.NewRequest(http.MethodGet, "http://example.com/", nil), secret, nil, false); err == nil {
		t.Fatalf("expected issueAdminSession(nil store) to fail")
	}
}

func TestOAuthSanitizeAdminReturnToVectors(t *testing.T) {
	t.Parallel()

	cases := []struct {
		name      string
		raw       string
		adminPath string
		want      string
	}{
		{name: "empty", raw: "", adminPath: "/admin", want: "/admin"},
		{name: "whitespace", raw: "   \t  ", adminPath: "/admin", want: "/admin"},
		{name: "exact_admin_path", raw: "/admin", adminPath: "/admin", want: "/admin"},
		{name: "admin_subpath_with_query_and_fragment", raw: "/admin/servers?tab=alerts#top", adminPath: "/admin", want: "/admin/servers?tab=alerts#top"},
		{name: "custom_admin_path", raw: "/secret-panel/settings?x=1", adminPath: "/secret-panel", want: "/secret-panel/settings?x=1"},
		{name: "query_only_defaults_to_admin_path", raw: "?tab=2", adminPath: "/panel", want: "/panel?tab=2"},
		{name: "invalid_admin_path_falls_back", raw: "/admin/ok", adminPath: "/dashboard", want: "/admin/ok"},
		{name: "protocol_relative_evil", raw: "//evil.com", adminPath: "/admin", want: "/admin"},
		{name: "protocol_relative_with_admin_prefix", raw: "//evil.com/admin", adminPath: "/admin", want: "/admin"},
		{name: "triple_slash_evil", raw: "///evil.com/admin", adminPath: "/admin", want: "/admin"},
		{name: "https_absolute_url", raw: "https://evil.com/admin", adminPath: "/admin", want: "/admin"},
		{name: "http_absolute_url", raw: "http://evil.com/admin", adminPath: "/admin", want: "/admin"},
		{name: "javascript_scheme", raw: "javascript:alert(1)", adminPath: "/admin", want: "/admin"},
		{name: "backslash_open_redirect", raw: `/\evil.com`, adminPath: "/admin", want: "/admin"},
		{name: "backslash_after_admin", raw: `/admin\@evil.com`, adminPath: "/admin", want: "/admin"},
		{name: "dotdot_traversal", raw: "/admin/../evil", adminPath: "/admin", want: "/admin"},
		{name: "encoded_dotdot_traversal", raw: "/admin/%2e%2e/evil", adminPath: "/admin", want: "/admin"},
		{name: "dot_segment", raw: "/admin/./servers", adminPath: "/admin", want: "/admin"},
		{name: "sibling_prefix_confusion", raw: "/admin-evil/steal", adminPath: "/admin", want: "/admin"},
		{name: "outside_admin_path", raw: "/login", adminPath: "/admin", want: "/admin"},
		{name: "crlf_injection", raw: "/admin\r\nLocation: https://evil.com", adminPath: "/admin", want: "/admin"},
		{name: "nul_byte_control_char", raw: "/admin/ok\x00evil", adminPath: "/admin", want: "/admin"},
		{name: "userinfo_authority", raw: "//user:pass@evil.com/admin", adminPath: "/admin", want: "/admin"},
	}

	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			t.Parallel()
			if got := sfSanitizeAdminReturnTo(tc.raw, tc.adminPath); got != tc.want {
				t.Fatalf("sfSanitizeAdminReturnTo(%q, %q) = %q, want %q", tc.raw, tc.adminPath, got, tc.want)
			}
		})
	}
}

func FuzzSanitizeAdminReturnTo(f *testing.F) {
	seeds := [][2]string{
		{"", "/admin"},
		{"/admin", "/admin"},
		{"/admin/servers?tab=1#top", "/admin"},
		{"/custom/settings?a=b", "/custom"},
		{"//evil.com", "/admin"},
		{"//evil.com/admin", "/admin"},
		{"///evil.com/admin", "/admin"},
		{"https://evil.com/admin", "/admin"},
		{`/\evil.com`, "/admin"},
		{`/admin\evil`, "/admin"},
		{"/admin/../evil", "/admin"},
		{"/admin/%2e%2e/evil", "/admin"},
		{"/admin/./sub", "/admin"},
		{"/admin-evil", "/admin"},
		{"/admin\r\nLocation: https://evil.com", "/admin"},
		{"/admin\x00/x", "/admin"},
		{"?tab=1", "/panel"},
		{"#frag", "/panel"},
		{"javascript:alert(1)", "/admin"},
		{"/admin/%2f/ok", "/admin"},
		{"/admin", "/dashboard"},
		{" ? #", " "},
		{"/admin?a=1 #", "/admin"},
	}
	for _, s := range seeds {
		f.Add(s[0], s[1])
	}

	f.Fuzz(func(t *testing.T, raw, adminPath string) {
		expectedBase, err := normalizeAdminPath(adminPath)
		if err != nil {
			expectedBase = "/admin"
		}
		out := sfSanitizeAdminReturnTo(raw, adminPath)
		if out == "" || !strings.HasPrefix(out, "/") || strings.HasPrefix(out, "//") {
			t.Fatalf("unsafe prefix for (%q, %q) -> %q", raw, adminPath, out)
		}
		if strings.Contains(out, "\\") {
			t.Fatalf("output contains backslash for (%q, %q) -> %q", raw, adminPath, out)
		}
		p, err := url.Parse(out)
		if err != nil {
			t.Fatalf("output failed url.Parse for (%q, %q) -> %q: %v", raw, adminPath, out, err)
		}
		if p.IsAbs() || p.Scheme != "" || p.Host != "" || p.User != nil {
			t.Fatalf("output must be origin-relative for (%q, %q) -> %q (parsed=%+v)", raw, adminPath, out, p)
		}
		if p.Path != expectedBase && !strings.HasPrefix(p.Path, expectedBase+"/") {
			t.Fatalf("output path %q escaped adminBase %q for raw=%q", p.Path, expectedBase, raw)
		}
		if slices.ContainsFunc(strings.Split(p.Path, "/"), func(seg string) bool { return seg == "." || seg == ".." }) {
			t.Fatalf("output path contains dot traversal segment: %q", p.Path)
		}
		again := sfSanitizeAdminReturnTo(out, adminPath)
		pAgain, err := url.Parse(again)
		if err != nil {
			t.Fatalf("second pass output failed url.Parse: %q -> %v", again, err)
		}
		if pAgain.Path != p.Path || pAgain.RawQuery != p.RawQuery || pAgain.Fragment != p.Fragment {
			t.Fatalf("sfSanitizeAdminReturnTo not semantically idempotent: first=%q second=%q (raw=%q adminPath=%q)", out, again, raw, adminPath)
		}
		if third := sfSanitizeAdminReturnTo(again, adminPath); third != again {
			t.Fatalf("sfSanitizeAdminReturnTo not string-idempotent after canonicalization: second=%q third=%q (raw=%q adminPath=%q)", again, third, raw, adminPath)
		}
	})
}

func TestOAuthMatchEmailTruthTableMatrix(t *testing.T) {
	t.Parallel()

	// Exhaustive 2 x 2 x 3 x 3 truth table over:
	//   requireVerified x primaryVerified x emailMatchMode x domainMatchMode
	// plus verified secondary email presence.
	type matchMode int
	const (
		matchNone matchMode = iota
		matchPrimary
		matchSecondary
	)

	for _, requireVerified := range []bool{false, true} {
		for _, primaryVerified := range []bool{false, true} {
			for _, hasSecondary := range []bool{false, true} {
				for _, emailMode := range []matchMode{matchNone, matchPrimary, matchSecondary} {
					for _, domainMode := range []matchMode{matchNone, matchPrimary, matchSecondary} {
						id := adminOAuthIdentity{
							Email:         "  Primary@Primary.Example  ",
							EmailVerified: primaryVerified,
						}
						if hasSecondary {
							id.VerifiedEmails = []string{"  Secondary@Second.Example  "}
						}
						var allowedEmails, allowedDomains []string
						switch emailMode {
						case matchPrimary:
							allowedEmails = []string{" primary@primary.example "}
						case matchSecondary:
							allowedEmails = []string{"secondary@second.example"}
						}
						switch domainMode {
						case matchPrimary:
							allowedDomains = []string{" primary.example "}
						case matchSecondary:
							allowedDomains = []string{"second.example"}
						}

						// Reference specification from oauth.go:455:
						// - A candidate matches email allowlist iff emailHit && (!requireVerified || candVerified)
						// - A candidate matches domain allowlist iff domainHit && candVerified (domain NEVER allows unverified!)
						primaryAllowed := (emailMode == matchPrimary && (!requireVerified || primaryVerified)) ||
							(domainMode == matchPrimary && primaryVerified)
						secondaryAllowed := hasSecondary && (emailMode == matchSecondary || domainMode == matchSecondary)
						wantAllowed := primaryAllowed || secondaryAllowed

						err := matchOAuthEmail(id, allowedEmails, allowedDomains, requireVerified)
						if (err == nil) != wantAllowed {
							t.Fatalf("matrix mismatch reqVer=%v primVer=%v hasSec=%v emailMode=%d domainMode=%d: err=%v wantAllowed=%v",
								requireVerified, primaryVerified, hasSecondary, emailMode, domainMode, err, wantAllowed)
						}
						// Security invariant: if requireVerified && no verified candidate exists, NEVER allow.
						if requireVerified && !primaryVerified && !hasSecondary && err == nil {
							t.Fatalf("SECURITY VIOLATION: granted access with requireVerified=true and zero verified emails")
						}
						// Security invariant: domain allowlist NEVER grants access to an unverified primary email.
						if emailMode == matchNone && domainMode == matchPrimary && !primaryVerified && !hasSecondary && err == nil {
							t.Fatalf("SECURITY VIOLATION: domain allowlist granted access to unverified email")
						}
					}
				}
			}
		}
	}

	// Edge cases: empty emails, email missing '@', whitespace/case normalization, explicit error reasons.
	if err := matchOAuthEmail(adminOAuthIdentity{}, []string{"a@b.com"}, nil, false); err == nil || err.Error() != "email missing" {
		t.Fatalf("expected email missing, got %v", err)
	}
	if err := matchOAuthEmail(adminOAuthIdentity{Email: "no-at-sign", EmailVerified: true}, nil, []string{"no-at-sign"}, true); err == nil || err.Error() != "email not allowed" {
		t.Fatalf("expected email without @ rejected as not allowed, got %v", err)
	}
	if err := matchOAuthEmail(adminOAuthIdentity{Email: "alice@example.com", EmailVerified: false}, []string{"alice@example.com"}, nil, true); err == nil || err.Error() != "email not verified" {
		t.Fatalf("expected email not verified, got %v", err)
	}
	if err := matchOAuthEmail(adminOAuthIdentity{Email: "alice@example.com", EmailVerified: false}, nil, []string{"example.com"}, false); err == nil || err.Error() != "email not verified" {
		t.Fatalf("expected unverified domain match rejected as email not verified, got %v", err)
	}
}

func TestOAuthSettingsNormalizationRedactionAndValidation(t *testing.T) {
	t.Parallel()

	// Domain normalization strips @, lowercases, trims, deduplicates identical entries, and drops invalid spaces/slashes.
	domains := sfNormalizeDomains([]string{" @Example.COM ", " @example.com ", "Other.ORG", "other.org", "bad domain.com", "a/b.com", `a\b.com`, "", "@"})
	if !slices.Equal(domains, []string{"example.com", "other.org"}) {
		t.Fatalf("unexpected normalized domains: %v", domains)
	}

	// Disabling password login without any ready provider auto-re-enables password login in normalizeAdminAuthSettings,
	// and fails validateAdminAuthSettings.
	lockedOut := AdminAuthSettings{PasswordLoginEnabled: false}
	if err := validateAdminAuthSettings(lockedOut); err == nil {
		t.Fatalf("expected validateAdminAuthSettings to reject disabling password login without OAuth/OIDC")
	}
	if norm := normalizeAdminAuthSettings(lockedOut); !norm.PasswordLoginEnabled {
		t.Fatalf("expected normalizeAdminAuthSettings to force PasswordLoginEnabled=true")
	}

	// preserveAdminAuthSecrets retains secrets only when clientID (and OIDC issuer) match, and clears on mismatch.
	existing := AdminAuthSettings{
		PasswordLoginEnabled: true,
		GitHub: OAuth2ProviderSettings{
			Enabled:       true,
			ClientID:      "gh-1",
			ClientSecret:  "gh-secret",
			AllowedLogins: []string{"alice"},
		},
		OIDC: OIDCProviderSettings{
			Enabled:         true,
			IssuerURL:       "https://idp.example.com/",
			ClientID:        "oidc-1",
			ClientSecret:    "oidc-secret",
			AllowedSubjects: []string{"sub-1"},
		},
	}
	redacted := redactAdminAuthSettings(existing)
	if redacted.GitHub.ClientSecret != "" || redacted.OIDC.ClientSecret != "" {
		t.Fatalf("expected secrets redacted: %+v", redacted)
	}
	preserved := preserveAdminAuthSecrets(redacted, existing)
	if preserved.GitHub.ClientSecret != "gh-secret" || preserved.OIDC.ClientSecret != "oidc-secret" {
		t.Fatalf("expected secrets preserved when IDs match: %+v", preserved)
	}
	changedID := redacted
	changedID.GitHub.ClientID = "gh-2"
	changedID.OIDC.IssuerURL = "https://other.example.com"
	notPreserved := preserveAdminAuthSecrets(changedID, existing)
	if notPreserved.GitHub.ClientSecret != "" || notPreserved.OIDC.ClientSecret != "" {
		t.Fatalf("must NOT carry secrets across changed client_id/issuer_url: %+v", notPreserved)
	}

	// mergeAdminAuthSettings preserves fallback PasswordLoginEnabled when existing has none ready.
	merged := mergeAdminAuthSettings(AdminAuthSettings{PasswordLoginEnabled: false}, defaultAdminAuthSettings())
	if !merged.PasswordLoginEnabled {
		t.Fatalf("expected mergeAdminAuthSettings to keep password login enabled")
	}

	// buildAdminLoginConfig exposes both GitHub and OIDC when configured.
	st := newTestStore(t)
	st.mu.Lock()
	st.settings.AdminAuth = existing
	st.mu.Unlock()
	cfg := buildAdminLoginConfig(st)
	provs, _ := cfg["oauth_providers"].([]map[string]string)
	if len(provs) != 2 || provs[0]["id"] != "github" || provs[1]["id"] != "oidc" {
		t.Fatalf("unexpected buildAdminLoginConfig providers: %#v", cfg)
	}
}
