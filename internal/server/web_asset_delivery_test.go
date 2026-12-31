package server

import (
	"bytes"
	"compress/gzip"
	"io"
	"io/fs"
	"net/http"
	"net/http/httptest"
	"path"
	"strconv"
	"strings"
	"testing"
	"testing/fstest"
)

type assetOverlayFS struct {
	base  fs.FS
	extra fstest.MapFS
}

func (o assetOverlayFS) Open(name string) (fs.File, error) {
	if f, err := o.extra.Open(name); err == nil {
		return f, nil
	}
	return o.base.Open(name)
}

func (o assetOverlayFS) ReadDir(name string) ([]fs.DirEntry, error) {
	baseEntries, baseErr := fs.ReadDir(o.base, name)
	extraEntries, extraErr := fs.ReadDir(o.extra, name)
	if baseErr != nil && extraErr != nil {
		return nil, baseErr
	}
	seen := make(map[string]struct{}, len(baseEntries)+len(extraEntries))
	merged := make([]fs.DirEntry, 0, len(baseEntries)+len(extraEntries))
	for _, e := range baseEntries {
		seen[e.Name()] = struct{}{}
		merged = append(merged, e)
	}
	for _, e := range extraEntries {
		if _, ok := seen[e.Name()]; !ok {
			merged = append(merged, e)
		}
	}
	return merged, nil
}

func gunzipBytes(t *testing.T, compressed []byte) []byte {
	t.Helper()
	r, err := gzip.NewReader(bytes.NewReader(compressed))
	if err != nil {
		t.Fatalf("gzip.NewReader failed: %v", err)
	}
	defer r.Close()
	out, err := io.ReadAll(r)
	if err != nil {
		t.Fatalf("gzip read failed: %v", err)
	}
	return out
}

func assertSingleVaryAcceptEncoding(t *testing.T, label string, h http.Header) {
	t.Helper()
	count := 0
	for _, v := range h.Values("Vary") {
		for _, part := range strings.Split(v, ",") {
			if strings.EqualFold(strings.TrimSpace(part), "Accept-Encoding") {
				count++
			}
		}
	}
	if count != 1 {
		t.Fatalf("%s expected exactly one Vary: Accept-Encoding token, got headers=%v", label, h.Values("Vary"))
	}
}

func TestEmbeddedWebBundlesCSPSafeAndRawSourcesExcluded(t *testing.T) {
	if err := verifyEmbeddedWebAssets(); err != nil {
		t.Fatalf("verifyEmbeddedWebAssets failed: %v", err)
	}

	for _, forbidden := range []string{"web/package.json", "web/index.html", "web/admin/index.html", "web/src/entries/public.tsx", "web/src/entries/admin.tsx"} {
		if _, err := webFS.Open(forbidden); err == nil {
			t.Fatalf("raw source file %s must not be embedded in webFS", forbidden)
		}
	}

	pubHTML, err := webFS.ReadFile("web/dist/index.html")
	if err != nil {
		t.Fatalf("read web/dist/index.html failed: %v", err)
	}
	admHTML, err := webFS.ReadFile("web/dist/admin/index.html")
	if err != nil {
		t.Fatalf("read web/dist/admin/index.html failed: %v", err)
	}

	for _, tc := range []struct {
		name string
		html string
	}{
		{"web/dist/index.html", string(pubHTML)},
		{"web/dist/admin/index.html", string(admHTML)},
	} {
		if strings.Contains(tc.html, "../assets/") {
			t.Fatalf("%s must not contain ../assets/ references", tc.name)
		}
		if !strings.Contains(tc.html, `<script src="./assets/theme-boot.js"></script>`) {
			t.Fatalf("%s must load external ./assets/theme-boot.js", tc.name)
		}
		for _, m := range scInlineScriptPattern.FindAllStringSubmatch(tc.html, -1) {
			if !strings.Contains(strings.ToLower(m[1]), `src="`) || strings.TrimSpace(m[2]) != "" {
				t.Fatalf("%s contains inline script violating CSP script-src 'self'", tc.name)
			}
		}
	}

	if strings.Contains(string(pubHTML), "./assets/admin-") {
		t.Fatalf("web/dist/index.html must not preload or import admin bundle")
	}
	if !strings.Contains(string(pubHTML), "./assets/public-") {
		t.Fatalf("web/dist/index.html must reference hashed public-*.js bundle")
	}
	if !strings.Contains(string(admHTML), "./assets/admin-") {
		t.Fatalf("web/dist/admin/index.html must reference hashed admin-*.js bundle")
	}
}

func TestFontAndLicenseDeduplicationInEmbeddedFS(t *testing.T) {
	fontFiles := map[string][]string{}
	licenseFiles := map[string][]string{}
	var builtCSS []byte

	err := fs.WalkDir(webFS, ".", func(p string, d fs.DirEntry, err error) error {
		if err != nil || d.IsDir() {
			return err
		}
		base := path.Base(p)
		switch strings.ToLower(path.Ext(base)) {
		case ".woff2", ".woff":
			fontFiles[base] = append(fontFiles[base], p)
		}
		if strings.HasSuffix(base, "-OFL.txt") {
			licenseFiles[base] = append(licenseFiles[base], p)
		}
		if strings.HasPrefix(p, "web/dist/assets/") && strings.HasSuffix(p, ".css") {
			data, rerr := webFS.ReadFile(p)
			if rerr != nil {
				return rerr
			}
			builtCSS = append(builtCSS, data...)
		}
		return nil
	})
	if err != nil {
		t.Fatalf("walk webFS failed: %v", err)
	}

	if len(fontFiles) == 0 {
		t.Fatalf("expected embedded woff2 fonts in web/dist/assets")
	}
	for name, paths := range fontFiles {
		if len(paths) != 1 || paths[0] != "web/dist/assets/"+name {
			t.Fatalf("expected single canonical embedded copy of %s at web/dist/assets/%s, got %v", name, name, paths)
		}
	}
	for _, name := range scSharedFontAssets {
		if len(fontFiles[name]) != 1 {
			t.Fatalf("expected shared font %s in web/dist/assets, got %v", name, fontFiles[name])
		}
	}

	if len(licenseFiles) != len(scSharedLicenseAssets) {
		t.Fatalf("expected %d embedded license files, got %v", len(scSharedLicenseAssets), licenseFiles)
	}
	for _, name := range scSharedLicenseAssets {
		paths := licenseFiles[name]
		if len(paths) != 1 || paths[0] != "web/dist/assets/"+name {
			t.Fatalf("expected single canonical embedded copy of %s at web/dist/assets/%s, got %v", name, name, paths)
		}
	}

	if len(builtCSS) == 0 {
		t.Fatalf("expected built CSS bundle in web/dist/assets/*.css")
	}
	cssText := string(builtCSS)
	if strings.Contains(cssText, "/assets/") || strings.Contains(cssText, "../assets/") {
		t.Fatalf("built CSS must reference relative ./ fonts instead of /assets/ or ../assets/")
	}
	for _, font := range scSharedFontAssets {
		if !strings.Contains(cssText, "./"+font) {
			t.Fatalf("built CSS must reference relative ./%s for reverse-proxy and custom AdminPath compatibility", font)
		}
	}
}

func TestWebAssetDeliverySinglePortAndSplitPortModes(t *testing.T) {
	webRoot, err := fs.Sub(webFS, "web")
	if err != nil {
		t.Fatalf("fs.Sub failed: %v", err)
	}

	var hashedPublicJS, hashedAdminJS, hashedCSS, hashedSVG string
	assetEntries, err := fs.ReadDir(webRoot, "dist/assets")
	if err != nil {
		t.Fatalf("ReadDir dist/assets failed: %v", err)
	}
	for _, e := range assetEntries {
		if e.IsDir() {
			continue
		}
		switch {
		case strings.HasPrefix(e.Name(), "public-") && strings.HasSuffix(e.Name(), ".js"):
			hashedPublicJS = e.Name()
		case strings.HasPrefix(e.Name(), "admin-") && strings.HasSuffix(e.Name(), ".js"):
			hashedAdminJS = e.Name()
		case strings.HasSuffix(e.Name(), ".css"):
			hashedCSS = e.Name()
		case strings.HasSuffix(e.Name(), ".svg") && scHashedAdminAsset.MatchString("assets/"+e.Name()):
			hashedSVG = e.Name()
		}
	}
	if hashedPublicJS == "" || hashedAdminJS == "" || hashedCSS == "" {
		t.Fatalf("expected hashed public/admin JS and CSS, got pub=%q adm=%q css=%q", hashedPublicJS, hashedAdminJS, hashedCSS)
	}
	if hashedSVG == "" {
		// Decorative UI SVGs are no longer bundled; overlay a synthetic compressible
		// content-hashed SVG fixture so hashed image/svg+xml immutable+gzip delivery
		// remains fully exercised across all routing modes.
		hashedSVG = "fixture-svg-a1b2c3d4.svg"
		svgFixture := []byte(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64">` +
			strings.Repeat(`<rect x="4" y="4" width="56" height="56" fill="none" stroke="#111"/>`, 32) +
			`</svg>`)
		webRoot = assetOverlayFS{
			base: webRoot,
			extra: fstest.MapFS{
				"dist/assets/" + hashedSVG: &fstest.MapFile{Data: svgFixture},
			},
		}
	}

	modes := []struct {
		name      string
		splitMode bool
		adminPath string
		prefix    string
	}{
		{name: "single-port-default", splitMode: false, adminPath: "/admin"},
		{name: "split-port-default", splitMode: true, adminPath: "/admin"},
		{name: "single-port-nested-admin-and-prefix", splitMode: false, adminPath: "/ops/panel", prefix: "/cm"},
		{name: "split-port-nested-admin-and-prefix", splitMode: true, adminPath: "/ops/panel", prefix: "/cm"},
	}

	for _, mode := range modes {
		t.Run(mode.name, func(t *testing.T) {
			store := newTestStore(t)
			store.settings.AdminPath = mode.adminPath
			hub := &Hub{}
			pubMux, admMux, err := newRouteMuxes(routeDeps{
				cfg:                 Config{JWTSecret: "asset-delivery-secret"},
				store:               store,
				hub:                 hub,
				splitMode:           mode.splitMode,
				trustedProxyHeaders: mode.prefix != "",
				webRoot:             webRoot,
			})
			if err != nil {
				t.Fatalf("newRouteMuxes failed: %v", err)
			}

			wrap := func(h http.Handler) http.Handler {
				if mode.prefix != "" {
					h = stripForwardedPrefixPath(h, true)
				}
				return withGzip(h)
			}
			pubHandler := wrap(pubMux)
			admHandler := wrap(admMux)

			newReq := func(method, p string) *http.Request {
				req := httptest.NewRequest(method, mode.prefix+p, nil)
				if mode.prefix != "" {
					req.Header.Set("X-Forwarded-Prefix", mode.prefix)
				}
				return req
			}

			// 1. Public & Admin HTML pages return 200 and inject prefix/boot metadata.
			{
				recPub := httptest.NewRecorder()
				pubHandler.ServeHTTP(recPub, newReq(http.MethodGet, "/"))
				if recPub.Code != http.StatusOK || !strings.Contains(recPub.Header().Get("Content-Type"), "text/html") {
					t.Fatalf("GET / expected 200 text/html, got %d ct=%q", recPub.Code, recPub.Header().Get("Content-Type"))
				}
				if mode.prefix != "" && !strings.Contains(recPub.Body.String(), `<base href="`+mode.prefix+`/" />`) {
					t.Fatalf("GET / expected <base href=%q/> injection behind X-Forwarded-Prefix", mode.prefix)
				}

				recAdm := httptest.NewRecorder()
				admHandler.ServeHTTP(recAdm, newReq(http.MethodGet, mode.adminPath+"/"))
				if recAdm.Code != http.StatusOK || !strings.Contains(recAdm.Header().Get("Content-Type"), "text/html") {
					t.Fatalf("GET %s/ expected 200 text/html, got %d ct=%q", mode.adminPath, recAdm.Code, recAdm.Header().Get("Content-Type"))
				}
				if !strings.Contains(recAdm.Body.String(), `name="vitals-admin-boot"`) {
					t.Fatalf("GET %s/ expected vitals-admin-boot meta injection", mode.adminPath)
				}
			}

			// 2. Content-hashed JS/CSS/SVG assets: immutable caching, precompressed gzip, exact Content-Length, single Vary, weak ETag -> 304, HEAD, Range, 405.
			hashedChecks := []struct {
				h         http.Handler
				urlPath   string
				embedPath string
				wantCT    string
			}{
				{pubHandler, "/assets/" + hashedPublicJS, "dist/assets/" + hashedPublicJS, "text/javascript; charset=utf-8"},
				{pubHandler, "/assets/" + hashedCSS, "dist/assets/" + hashedCSS, "text/css; charset=utf-8"},
				{pubHandler, "/assets/" + hashedSVG, "dist/assets/" + hashedSVG, "image/svg+xml"},
				{admHandler, mode.adminPath + "/assets/" + hashedAdminJS, "dist/assets/" + hashedAdminJS, "text/javascript; charset=utf-8"},
				{admHandler, mode.adminPath + "/assets/" + hashedCSS, "dist/assets/" + hashedCSS, "text/css; charset=utf-8"},
				{admHandler, mode.adminPath + "/assets/" + hashedSVG, "dist/assets/" + hashedSVG, "image/svg+xml"},
			}
			for _, tc := range hashedChecks {
				wantRaw, err := fs.ReadFile(webRoot, tc.embedPath)
				if err != nil {
					t.Fatalf("read %s failed: %v", tc.embedPath, err)
				}

				recGz := httptest.NewRecorder()
				reqGz := newReq(http.MethodGet, tc.urlPath)
				reqGz.Header.Set("Accept-Encoding", "gzip")
				tc.h.ServeHTTP(recGz, reqGz)
				if recGz.Code != http.StatusOK {
					t.Fatalf("GET %s (gzip) expected 200, got %d", tc.urlPath, recGz.Code)
				}
				if gotCT := recGz.Header().Get("Content-Type"); gotCT != tc.wantCT {
					t.Fatalf("GET %s Content-Type=%q, want %q", tc.urlPath, gotCT, tc.wantCT)
				}
				if gotCC := recGz.Header().Get("Cache-Control"); gotCC != "public, max-age=31536000, immutable" {
					t.Fatalf("GET %s Cache-Control=%q, want immutable", tc.urlPath, gotCC)
				}
				if gotEnc := recGz.Header().Get("Content-Encoding"); gotEnc != "gzip" {
					t.Fatalf("GET %s expected Content-Encoding=gzip, got %q", tc.urlPath, gotEnc)
				}
				if gotCL := recGz.Header().Get("Content-Length"); gotCL != strconv.Itoa(recGz.Body.Len()) {
					t.Fatalf("GET %s expected precompressed Content-Length=%d, got %q", tc.urlPath, recGz.Body.Len(), gotCL)
				}
				assertSingleVaryAcceptEncoding(t, tc.urlPath+" (gzip)", recGz.Header())
				if recGz.Body.Len() >= len(wantRaw) {
					t.Fatalf("GET %s gzipped body (%d) should be smaller than raw (%d)", tc.urlPath, recGz.Body.Len(), len(wantRaw))
				}
				if decoded := gunzipBytes(t, recGz.Body.Bytes()); !bytes.Equal(decoded, wantRaw) {
					t.Fatalf("GET %s gunzipped payload mismatch (got %d bytes, want %d bytes)", tc.urlPath, len(decoded), len(wantRaw))
				}
				etag := recGz.Header().Get("ETag")
				if !strings.HasPrefix(etag, `W/"`) {
					t.Fatalf("GET %s expected weak ETag, got %q", tc.urlPath, etag)
				}

				recRaw := httptest.NewRecorder()
				tc.h.ServeHTTP(recRaw, newReq(http.MethodGet, tc.urlPath))
				if recRaw.Code != http.StatusOK || recRaw.Header().Get("Content-Encoding") != "" || recRaw.Header().Get("ETag") != etag || !bytes.Equal(recRaw.Body.Bytes(), wantRaw) {
					t.Fatalf("GET %s (raw) mismatch: code=%d enc=%q etag=%q", tc.urlPath, recRaw.Code, recRaw.Header().Get("Content-Encoding"), recRaw.Header().Get("ETag"))
				}
				assertSingleVaryAcceptEncoding(t, tc.urlPath+" (raw)", recRaw.Header())

				for _, inm := range []string{etag, strings.TrimPrefix(etag, "W/"), `"other", ` + etag} {
					rec304 := httptest.NewRecorder()
					req304 := newReq(http.MethodGet, tc.urlPath)
					req304.Header.Set("Accept-Encoding", "gzip")
					req304.Header.Set("If-None-Match", inm)
					tc.h.ServeHTTP(rec304, req304)
					if rec304.Code != http.StatusNotModified || rec304.Body.Len() != 0 || rec304.Header().Get("Content-Encoding") != "" {
						t.Fatalf("304 %s If-None-Match=%s mismatch: code=%d len=%d enc=%q", tc.urlPath, inm, rec304.Code, rec304.Body.Len(), rec304.Header().Get("Content-Encoding"))
					}
					assertSingleVaryAcceptEncoding(t, tc.urlPath+" (304)", rec304.Header())
				}

				recHead := httptest.NewRecorder()
				reqHead := newReq(http.MethodHead, tc.urlPath)
				reqHead.Header.Set("Accept-Encoding", "gzip")
				tc.h.ServeHTTP(recHead, reqHead)
				if recHead.Code != http.StatusOK || recHead.Body.Len() != 0 || recHead.Header().Get("Content-Encoding") != "gzip" || recHead.Header().Get("Content-Length") != strconv.Itoa(recGz.Body.Len()) {
					t.Fatalf("HEAD %s mismatch: code=%d body=%d enc=%q cl=%q", tc.urlPath, recHead.Code, recHead.Body.Len(), recHead.Header().Get("Content-Encoding"), recHead.Header().Get("Content-Length"))
				}

				recRange := httptest.NewRecorder()
				reqRange := newReq(http.MethodGet, tc.urlPath)
				reqRange.Header.Set("Accept-Encoding", "gzip")
				reqRange.Header.Set("Range", "bytes=0-63")
				tc.h.ServeHTTP(recRange, reqRange)
				if recRange.Code != http.StatusPartialContent || recRange.Header().Get("Content-Encoding") != "" || !bytes.Equal(recRange.Body.Bytes(), wantRaw[:64]) {
					t.Fatalf("Range GET %s failed: code=%d enc=%q len=%d", tc.urlPath, recRange.Code, recRange.Header().Get("Content-Encoding"), recRange.Body.Len())
				}
			}

			// POST on static asset -> 405 Method Not Allowed.
			recPost := httptest.NewRecorder()
			pubHandler.ServeHTTP(recPost, newReq(http.MethodPost, "/assets/"+hashedPublicJS))
			if recPost.Code != http.StatusMethodNotAllowed || recPost.Header().Get("Allow") != "GET, HEAD" {
				t.Fatalf("POST /assets/%s expected 405 Allow='GET, HEAD', got %d allow=%q", hashedPublicJS, recPost.Code, recPost.Header().Get("Allow"))
			}

			// 3. Deduplicated fonts: 200 + font/woff2 + immutable + identical ETag/bytes + NOT gzipped on BOTH publicMux & adminMux.
			for _, font := range scSharedFontAssets {
				wantFont, err := fs.ReadFile(webRoot, path.Join("dist/assets", font))
				if err != nil {
					t.Fatalf("read canonical font %s failed: %v", font, err)
				}
				var refETag string
				endpoints := []struct {
					label string
					h     http.Handler
					p     string
				}{
					{"public /assets", pubHandler, "/assets/" + font},
					{"admin /assets", admHandler, "/assets/" + font},
					{"admin <adminPath>/assets", admHandler, mode.adminPath + "/assets/" + font},
				}
				for _, ep := range endpoints {
					rec := httptest.NewRecorder()
					req := newReq(http.MethodGet, ep.p)
					req.Header.Set("Accept-Encoding", "gzip")
					ep.h.ServeHTTP(rec, req)
					if rec.Code != http.StatusOK || rec.Header().Get("Content-Type") != "font/woff2" || rec.Header().Get("Cache-Control") != "public, max-age=31536000, immutable" || rec.Header().Get("Content-Encoding") != "" || !bytes.Equal(rec.Body.Bytes(), wantFont) {
						t.Fatalf("%s (%s) font response mismatch: code=%d ct=%q cc=%q enc=%q", ep.label, ep.p, rec.Code, rec.Header().Get("Content-Type"), rec.Header().Get("Cache-Control"), rec.Header().Get("Content-Encoding"))
					}
					etag := rec.Header().Get("ETag")
					if refETag == "" {
						refETag = etag
					} else if etag != refETag {
						t.Fatalf("%s font ETag %q != canonical %q", ep.label, etag, refETag)
					}

					rec304 := httptest.NewRecorder()
					req304 := newReq(http.MethodGet, ep.p)
					req304.Header.Set("If-None-Match", etag)
					ep.h.ServeHTTP(rec304, req304)
					if rec304.Code != http.StatusNotModified {
						t.Fatalf("%s If-None-Match expected 304, got %d", ep.label, rec304.Code)
					}
				}
			}

			// 4. Shared OFL licenses: served on /assets/<lic>, <adminPath>/assets/<lic>, and <adminPath>/<lic> with identical bytes & ETag.
			for _, lic := range scSharedLicenseAssets {
				recPub := httptest.NewRecorder()
				pubHandler.ServeHTTP(recPub, newReq(http.MethodGet, "/assets/"+lic))
				recAdm := httptest.NewRecorder()
				admHandler.ServeHTTP(recAdm, newReq(http.MethodGet, mode.adminPath+"/"+lic))
				recAdmAssets := httptest.NewRecorder()
				admHandler.ServeHTTP(recAdmAssets, newReq(http.MethodGet, mode.adminPath+"/assets/"+lic))
				if recPub.Code != http.StatusOK || recAdm.Code != http.StatusOK || recAdmAssets.Code != http.StatusOK {
					t.Fatalf("license %s expected 200 on all paths, got pub=%d adm=%d admAssets=%d", lic, recPub.Code, recAdm.Code, recAdmAssets.Code)
				}
				if recPub.Header().Get("ETag") != recAdm.Header().Get("ETag") || recPub.Header().Get("ETag") != recAdmAssets.Header().Get("ETag") || !bytes.Equal(recPub.Body.Bytes(), recAdm.Body.Bytes()) {
					t.Fatalf("license %s mismatch across endpoints", lic)
				}
			}

			// 5. Unhashed theme-boot.js & favicon.svg stay revalidated and uncompressed (<1024B).
			for _, tc := range []struct {
				h http.Handler
				p string
			}{
				{pubHandler, "/assets/theme-boot.js"},
				{admHandler, mode.adminPath + "/assets/theme-boot.js"},
				{pubHandler, "/favicon.svg"},
				{admHandler, mode.adminPath + "/favicon.svg"},
			} {
				rec := httptest.NewRecorder()
				req := newReq(http.MethodGet, tc.p)
				req.Header.Set("Accept-Encoding", "gzip")
				tc.h.ServeHTTP(rec, req)
				if rec.Code != http.StatusOK || rec.Header().Get("Cache-Control") != "public, max-age=0, must-revalidate" || rec.Header().Get("Content-Encoding") != "" {
					t.Fatalf("%s expected 200 revalidated uncompressed (<1024B), got code=%d cc=%q enc=%q", tc.p, rec.Code, rec.Header().Get("Cache-Control"), rec.Header().Get("Content-Encoding"))
				}
			}
		})
	}
}
