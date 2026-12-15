package server

import (
	"cmp"
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"log"
	"maps"
	"math"
	"net/url"
	"os"
	"path/filepath"
	"slices"
	"sort"
	"strings"
	"time"

	"vitals/internal/server/history"

	_ "modernc.org/sqlite"
)

const (
	stateDBFileName           = "vitals.db"
	legacyStateJSONFileName   = "state.json"
	sqliteSchemaVersion       = 2
	sqliteMagicHeader         = "SQLite format 3\x00"
	pendingClearAllOpKey      = "__CLEAR_ALL__"
	pendingNodeDeleteOpPrefix = "node:"
	maxTelegramBotOffsetRows  = 64
	maxAgentUpdateReportRows  = 1024
	agentUpdateReportTTLSec   = 7 * 24 * 3600
)

type sqliteAdminSettingsRow struct {
	AdminPath          string            `json:"admin_path"`
	AdminUser          string            `json:"admin_user"`
	AdminPass          string            `json:"admin_pass"`
	BootstrapAdminPass string            `json:"bootstrap_admin_pass,omitempty"`
	TurnstileSiteKey   string            `json:"turnstile_site_key,omitempty"`
	TurnstileSecretKey string            `json:"turnstile_secret_key,omitempty"`
	TokenSalt          string            `json:"token_salt,omitempty"`
	AuthToken          string            `json:"auth_token,omitempty"`
	LoginFailLimit     int               `json:"login_fail_limit,omitempty"`
	LoginFailWindowSec int64             `json:"login_fail_window_sec,omitempty"`
	LoginLockSec       int64             `json:"login_lock_sec,omitempty"`
	AdminAuth          AdminAuthSettings `json:"admin_auth,omitempty"`
}

type sqliteAgentSettingsRow struct {
	AgentToken    string `json:"agent_token,omitempty"`
	AgentEndpoint string `json:"agent_endpoint,omitempty"`
}

type sqliteSiteSettingsRow struct {
	PublicURL           string `json:"public_url,omitempty"`
	SiteTitle           string `json:"site_title,omitempty"`
	SiteIcon            string `json:"site_icon,omitempty"`
	SiteBackgroundImage string `json:"site_background_image,omitempty"`
	HomeTitle           string `json:"home_title,omitempty"`
	HomeSubtitle        string `json:"home_subtitle,omitempty"`
	Locale              string `json:"locale,omitempty"`
	RegionGroupDisabled bool   `json:"region_group_disabled,omitempty"`
	ShowConsoleButton   bool   `json:"show_console_button,omitempty"`
	ResourceHistoryDays int    `json:"resource_history_days,omitempty"`
}

type sqliteGroupsSettingsRow struct {
	Groups    []string    `json:"groups,omitempty"`
	GroupTree []GroupNode `json:"group_tree,omitempty"`
}

type sqliteAlertLegacySettingsRow struct {
	AlertWebhook         string  `json:"alert_webhook,omitempty"`
	AlertOfflineSec      int64   `json:"alert_offline_sec,omitempty"`
	AlertTelegramToken   string  `json:"alert_telegram_token,omitempty"`
	AlertTelegramUserIDs []int64 `json:"alert_telegram_user_ids,omitempty"`
	AlertTelegramUserID  int64   `json:"alert_telegram_user_id,omitempty"`
}

const sqliteSchemaTablesDDL = `
CREATE TABLE IF NOT EXISTS settings (
	key TEXT PRIMARY KEY,
	value_json TEXT NOT NULL,
	updated_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS notify_channels (
	position INTEGER PRIMARY KEY,
	id TEXT NOT NULL,
	type TEXT NOT NULL,
	name TEXT NOT NULL,
	enabled INTEGER NOT NULL,
	config_json TEXT NOT NULL,
	secrets_json TEXT NOT NULL,
	last_test_json TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS alert_rules (
	position INTEGER PRIMARY KEY,
	id TEXT NOT NULL,
	name TEXT NOT NULL,
	metric TEXT NOT NULL,
	enabled INTEGER NOT NULL,
	rule_json TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS test_catalog (
	position INTEGER PRIMARY KEY,
	id TEXT NOT NULL,
	name TEXT NOT NULL,
	type TEXT NOT NULL,
	host TEXT NOT NULL,
	port INTEGER NOT NULL,
	interval_sec INTEGER NOT NULL,
	scope_json TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS node_profiles (
	node_id TEXT PRIMARY KEY,
	server_id TEXT NOT NULL,
	alias TEXT NOT NULL,
	primary_group TEXT NOT NULL,
	region TEXT NOT NULL,
	agent_auth_token TEXT NOT NULL,
	alert_enabled INTEGER,
	expire_at INTEGER NOT NULL,
	traffic_limit_bytes INTEGER NOT NULL,
	updated_at INTEGER NOT NULL,
	profile_json TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS node_states (
	node_id TEXT PRIMARY KEY,
	hostname TEXT NOT NULL,
	os TEXT NOT NULL,
	arch TEXT NOT NULL,
	first_seen_unix INTEGER NOT NULL,
	last_seen_unix INTEGER NOT NULL,
	state_json TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS offline_sessions (
	node_id TEXT PRIMARY KEY,
	started_at INTEGER NOT NULL,
	session_json TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS alerted_nodes (
	node_id TEXT PRIMARY KEY,
	offline_since INTEGER NOT NULL,
	retry_count INTEGER NOT NULL,
	next_retry_at INTEGER NOT NULL,
	alerted_json TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS rule_alert_states (
	state_key TEXT PRIMARY KEY,
	node_id TEXT NOT NULL,
	rule_id TEXT NOT NULL,
	state TEXT NOT NULL,
	started_at INTEGER NOT NULL,
	state_json TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS pending_history_ops (
	op_key TEXT PRIMARY KEY,
	created_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS telegram_bot_offsets (
	bot_key TEXT PRIMARY KEY,
	last_update_id INTEGER NOT NULL,
	updated_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS agent_update_reports (
	node_id TEXT NOT NULL,
	update_id TEXT NOT NULL,
	state TEXT NOT NULL,
	version TEXT NOT NULL,
	message TEXT NOT NULL,
	updated_at INTEGER NOT NULL,
	PRIMARY KEY (node_id, update_id)
);
`

type sqliteAgentUpdateReportRow struct {
	NodeID    string
	UpdateID  string
	State     string
	Version   string
	Message   string
	UpdatedAt int64
}

func sqliteSafeUnix(t time.Time) int64 {
	if t.IsZero() {
		return 0
	}
	return t.Unix()
}

func sqliteDSN(path string) (string, error) {
	abs, err := filepath.Abs(path)
	if err != nil {
		return "", err
	}
	slashed := filepath.ToSlash(abs)
	if !strings.HasPrefix(slashed, "/") {
		slashed = "/" + slashed
	}
	u := &url.URL{
		Scheme:   "file",
		Path:     slashed,
		RawQuery: "_pragma=busy_timeout(5000)&_pragma=journal_mode(WAL)&_pragma=synchronous(NORMAL)&_pragma=foreign_keys(ON)",
	}
	return u.String(), nil
}

func openSQLiteStateDB(path string, create bool) (*sql.DB, error) {
	if strings.TrimSpace(path) == "" {
		return nil, errors.New("sqlite state db path required")
	}
	if create {
		if err := os.MkdirAll(filepath.Dir(path), 0o755); err != nil {
			return nil, err
		}
		if f, err := os.OpenFile(path, os.O_RDWR|os.O_CREATE|os.O_EXCL, 0o600); err == nil {
			_ = f.Close()
		} else if !errors.Is(err, os.ErrExist) {
			return nil, err
		}
	}
	dsn, err := sqliteDSN(path)
	if err != nil {
		return nil, err
	}
	db, err := sql.Open("sqlite", dsn)
	if err != nil {
		return nil, err
	}
	db.SetMaxOpenConns(1)
	db.SetMaxIdleConns(1)
	if err := db.PingContext(context.Background()); err != nil {
		_ = db.Close()
		return nil, err
	}
	return db, nil
}

func ensureSQLiteSchema(ctx context.Context, db *sql.DB) error {
	var userVer int
	if err := db.QueryRowContext(ctx, "PRAGMA user_version").Scan(&userVer); err != nil {
		return err
	}
	if userVer == sqliteSchemaVersion {
		return nil
	}
	tx, err := db.BeginTx(ctx, nil)
	if err != nil {
		return err
	}
	defer func() { _ = tx.Rollback() }()

	if _, err := tx.ExecContext(ctx, sqliteSchemaTablesDDL); err != nil {
		return err
	}
	// Safely deduplicate legacy or hand-edited rows before enforcing UNIQUE indexes.
	dedupStmts := []string{
		`DELETE FROM notify_channels WHERE position NOT IN (SELECT MIN(position) FROM notify_channels GROUP BY id)`,
		`DELETE FROM alert_rules WHERE position NOT IN (SELECT MIN(position) FROM alert_rules GROUP BY id)`,
		`DELETE FROM test_catalog WHERE position NOT IN (SELECT MIN(position) FROM test_catalog GROUP BY id)`,
		`DELETE FROM rule_alert_states WHERE rowid NOT IN (SELECT r1.rowid FROM rule_alert_states r1 WHERE NOT EXISTS (SELECT 1 FROM rule_alert_states r2 WHERE r2.node_id = r1.node_id AND r2.rule_id = r1.rule_id AND (r2.started_at > r1.started_at OR (r2.started_at = r1.started_at AND r2.rowid > r1.rowid))))`,
		`UPDATE node_profiles SET server_id = '' WHERE server_id != '' AND rowid NOT IN (SELECT MIN(rowid) FROM node_profiles WHERE server_id != '' GROUP BY server_id)`,
		`UPDATE node_profiles SET agent_auth_token = '' WHERE agent_auth_token != '' AND rowid NOT IN (SELECT MIN(rowid) FROM node_profiles WHERE agent_auth_token != '' GROUP BY agent_auth_token)`,
	}
	for _, stmt := range dedupStmts {
		if _, err := tx.ExecContext(ctx, stmt); err != nil {
			return err
		}
	}
	indexStmts := []string{
		`DROP INDEX IF EXISTS idx_notify_channels_id`,
		`CREATE UNIQUE INDEX IF NOT EXISTS idx_notify_channels_id ON notify_channels(id)`,
		`DROP INDEX IF EXISTS idx_alert_rules_id`,
		`CREATE UNIQUE INDEX IF NOT EXISTS idx_alert_rules_id ON alert_rules(id)`,
		`DROP INDEX IF EXISTS idx_test_catalog_id`,
		`CREATE UNIQUE INDEX IF NOT EXISTS idx_test_catalog_id ON test_catalog(id)`,
		`DROP INDEX IF EXISTS idx_node_profiles_server_id`,
		`CREATE UNIQUE INDEX IF NOT EXISTS idx_node_profiles_server_id ON node_profiles(server_id) WHERE server_id != ''`,
		`DROP INDEX IF EXISTS idx_node_profiles_agent_token`,
		`DROP INDEX IF EXISTS idx_node_profiles_agent_auth_token`,
		`CREATE UNIQUE INDEX IF NOT EXISTS idx_node_profiles_agent_auth_token ON node_profiles(agent_auth_token) WHERE agent_auth_token != ''`,
		`DROP INDEX IF EXISTS idx_rule_alert_states_node_rule`,
		`CREATE UNIQUE INDEX IF NOT EXISTS idx_rule_alert_states_node_rule ON rule_alert_states(node_id, rule_id)`,
	}
	for _, stmt := range indexStmts {
		if _, err := tx.ExecContext(ctx, stmt); err != nil {
			return err
		}
	}
	if _, err := tx.ExecContext(ctx, fmt.Sprintf("PRAGMA user_version = %d", sqliteSchemaVersion)); err != nil {
		return err
	}
	return tx.Commit()
}

func withSQLiteStateDB(path string, reusedDB *sql.DB, create bool, fn func(context.Context, *sql.DB) error) error {
	db := reusedDB
	if db == nil {
		if strings.TrimSpace(path) == "" || strings.EqualFold(filepath.Ext(path), ".json") {
			return nil
		}
		if !create {
			if _, err := os.Stat(path); errors.Is(err, os.ErrNotExist) {
				return nil
			} else if err != nil {
				return err
			}
			if err := validateExistingSQLiteHeader(path); err != nil {
				return err
			}
		}
		var err error
		db, err = openSQLiteStateDB(path, create)
		if err != nil {
			return err
		}
		defer func() { _ = closeSQLiteStateDB(db) }()
	}
	return fn(context.Background(), db)
}

func loadSQLiteTelegramBotOffset(path string, reusedDB *sql.DB, botKey string) (int64, error) {
	if strings.TrimSpace(botKey) == "" {
		return 0, nil
	}
	var lastID int64
	err := withSQLiteStateDB(path, reusedDB, false, func(ctx context.Context, db *sql.DB) error {
		var userVer int
		if err := db.QueryRowContext(ctx, "PRAGMA user_version").Scan(&userVer); err != nil {
			return err
		}
		if userVer < sqliteSchemaVersion {
			return nil
		}
		err := db.QueryRowContext(ctx, "SELECT last_update_id FROM telegram_bot_offsets WHERE bot_key = ?", botKey).Scan(&lastID)
		if errors.Is(err, sql.ErrNoRows) {
			return nil
		}
		return err
	})
	return lastID, err
}

func saveSQLiteTelegramBotOffset(path string, reusedDB *sql.DB, botKey string, lastUpdateID, now int64) error {
	if strings.TrimSpace(botKey) == "" || lastUpdateID <= 0 {
		return nil
	}
	return withSQLiteStateDB(path, reusedDB, true, func(ctx context.Context, db *sql.DB) error {
		if err := ensureSQLiteSchema(ctx, db); err != nil {
			return err
		}
		tx, err := db.BeginTx(ctx, nil)
		if err != nil {
			return err
		}
		defer func() { _ = tx.Rollback() }()
		if _, err := tx.ExecContext(ctx,
			`INSERT INTO telegram_bot_offsets(bot_key, last_update_id, updated_at) VALUES (?, ?, ?)
			 ON CONFLICT(bot_key) DO UPDATE SET
			   last_update_id = CASE WHEN excluded.last_update_id > telegram_bot_offsets.last_update_id THEN excluded.last_update_id ELSE telegram_bot_offsets.last_update_id END,
			   updated_at = excluded.updated_at`,
			botKey, lastUpdateID, now,
		); err != nil {
			return err
		}
		if _, err := tx.ExecContext(ctx,
			`DELETE FROM telegram_bot_offsets WHERE bot_key NOT IN (SELECT bot_key FROM telegram_bot_offsets ORDER BY updated_at DESC LIMIT ?)`,
			maxTelegramBotOffsetRows,
		); err != nil {
			return err
		}
		return tx.Commit()
	})
}

func loadSQLiteAgentUpdateReports(path string, reusedDB *sql.DB, now int64) ([]sqliteAgentUpdateReportRow, error) {
	var out []sqliteAgentUpdateReportRow
	err := withSQLiteStateDB(path, reusedDB, false, func(ctx context.Context, db *sql.DB) error {
		var userVer int
		if err := db.QueryRowContext(ctx, "PRAGMA user_version").Scan(&userVer); err != nil {
			return err
		}
		if userVer < sqliteSchemaVersion {
			return nil
		}
		cutoff := now - agentUpdateReportTTLSec
		rows, err := db.QueryContext(ctx,
			`SELECT node_id, update_id, state, version, message, updated_at
			 FROM agent_update_reports
			 WHERE updated_at >= ?
			 ORDER BY updated_at DESC
			 LIMIT ?`,
			cutoff, maxAgentUpdateReportRows,
		)
		if err != nil {
			return err
		}
		defer func() { _ = rows.Close() }()
		for rows.Next() {
			var r sqliteAgentUpdateReportRow
			if err := rows.Scan(&r.NodeID, &r.UpdateID, &r.State, &r.Version, &r.Message, &r.UpdatedAt); err != nil {
				return err
			}
			out = append(out, r)
		}
		return rows.Err()
	})
	return out, err
}

func upsertSQLiteAgentUpdateReport(path string, reusedDB *sql.DB, row sqliteAgentUpdateReportRow) error {
	if strings.TrimSpace(row.NodeID) == "" || strings.TrimSpace(row.UpdateID) == "" {
		return nil
	}
	return withSQLiteStateDB(path, reusedDB, true, func(ctx context.Context, db *sql.DB) error {
		if err := ensureSQLiteSchema(ctx, db); err != nil {
			return err
		}
		tx, err := db.BeginTx(ctx, nil)
		if err != nil {
			return err
		}
		defer func() { _ = tx.Rollback() }()
		if _, err := tx.ExecContext(ctx,
			`INSERT INTO agent_update_reports(node_id, update_id, state, version, message, updated_at)
			 VALUES (?, ?, ?, ?, ?, ?)
			 ON CONFLICT(node_id, update_id) DO UPDATE SET
			   state = excluded.state,
			   version = excluded.version,
			   message = excluded.message,
			   updated_at = excluded.updated_at`,
			row.NodeID, row.UpdateID, row.State, row.Version, row.Message, row.UpdatedAt,
		); err != nil {
			return err
		}
		cutoff := row.UpdatedAt - agentUpdateReportTTLSec
		if _, err := tx.ExecContext(ctx, `DELETE FROM agent_update_reports WHERE updated_at < ?`, cutoff); err != nil {
			return err
		}
		if _, err := tx.ExecContext(ctx,
			`DELETE FROM agent_update_reports WHERE rowid NOT IN (SELECT rowid FROM agent_update_reports ORDER BY updated_at DESC LIMIT ?)`,
			maxAgentUpdateReportRows,
		); err != nil {
			return err
		}
		return tx.Commit()
	})
}

func deleteSQLiteAgentUpdateReportsForNode(path string, reusedDB *sql.DB, nodeID string) error {
	return withSQLiteStateDB(path, reusedDB, false, func(ctx context.Context, db *sql.DB) error {
		var userVer int
		if err := db.QueryRowContext(ctx, "PRAGMA user_version").Scan(&userVer); err != nil {
			return err
		}
		if userVer < sqliteSchemaVersion {
			return nil
		}
		if nodeID == "" {
			_, err := db.ExecContext(ctx, `DELETE FROM agent_update_reports`)
			return err
		}
		_, err := db.ExecContext(ctx, `DELETE FROM agent_update_reports WHERE node_id = ?`, nodeID)
		return err
	})
}

func closeSQLiteStateDB(db *sql.DB) error {
	if db == nil {
		return nil
	}
	_, _ = db.ExecContext(context.Background(), "PRAGMA wal_checkpoint(TRUNCATE)")
	return db.Close()
}

func sqliteStateFileBytes(dbPath string) int64 {
	if strings.TrimSpace(dbPath) == "" {
		return 0
	}
	var total int64
	for _, p := range []string{dbPath, dbPath + "-wal", dbPath + "-shm"} {
		if info, err := os.Stat(p); err == nil && !info.IsDir() {
			total += info.Size()
		}
	}
	return total
}

func validateExistingSQLiteHeader(path string) error {
	info, err := os.Stat(path)
	if err != nil {
		return err
	}
	if info.IsDir() {
		return fmt.Errorf("state database path %s is a directory", path)
	}
	if info.Size() < int64(len(sqliteMagicHeader)) {
		return fmt.Errorf("sqlite database %s is empty or truncated (%d bytes)", path, info.Size())
	}
	f, err := os.Open(path)
	if err != nil {
		return err
	}
	defer f.Close()
	var hdr [16]byte
	if _, err := io.ReadFull(f, hdr[:]); err != nil {
		return fmt.Errorf("read sqlite header %s: %w", path, err)
	}
	if string(hdr[:]) != sqliteMagicHeader {
		return fmt.Errorf("invalid sqlite database header in %s", path)
	}
	return nil
}

func loadSQLitePersistedData(path string) (PersistedData, bool, error) {
	if _, err := os.Stat(path); errors.Is(err, os.ErrNotExist) {
		legacyPath := filepath.Join(filepath.Dir(path), legacyStateJSONFileName)
		legacy, ok, legErr := loadLegacyPersistedJSON(legacyPath)
		if legErr != nil {
			return PersistedData{}, false, legErr
		}
		if !ok {
			return PersistedData{}, false, nil
		}
		if err := saveSQLitePersistedData(path, nil, legacy); err != nil {
			return PersistedData{}, false, fmt.Errorf("迁移 legacy state.json 到 SQLite 失败: %w", err)
		}
		for _, oldPath := range []string{legacyPath, legacyPath + ".bak", legacyPath + ".new"} {
			if rmErr := os.Remove(oldPath); rmErr != nil && !errors.Is(rmErr, os.ErrNotExist) {
				log.Printf("清理已迁移的旧文件 %s 失败（%v）", oldPath, rmErr)
			}
		}
		log.Printf("已将 legacy %s 自动迁移至 SQLite 数据库: %s", legacyPath, path)
		return legacy, true, nil
	} else if err != nil {
		return PersistedData{}, false, err
	}
	if err := validateExistingSQLiteHeader(path); err != nil {
		return PersistedData{}, false, err
	}
	db, err := openSQLiteStateDB(path, false)
	if err != nil {
		return PersistedData{}, false, err
	}
	defer func() { _ = db.Close() }()
	return loadSQLitePersistedDataFromDB(db)
}

func loadSQLitePersistedDataFromDB(db *sql.DB) (PersistedData, bool, error) {
	ctx := context.Background()
	var userVer int
	if err := db.QueryRowContext(ctx, "PRAGMA user_version").Scan(&userVer); err != nil {
		return PersistedData{}, false, err
	}
	if userVer <= 0 {
		return PersistedData{}, false, fmt.Errorf("sqlite state database uninitialized or unrecognized schema version (%d)", userVer)
	}
	tx, err := db.BeginTx(ctx, &sql.TxOptions{ReadOnly: true})
	if err != nil {
		return PersistedData{}, false, err
	}
	defer func() { _ = tx.Rollback() }()

	payload := applyPersistedDataDefaults(PersistedData{})

	if err := readSQLiteSettingsTx(ctx, tx, &payload.Settings); err != nil {
		return PersistedData{}, false, err
	}
	if payload.Settings.NotifyChannels, err = readSQLiteNotifyChannelsTx(ctx, tx); err != nil {
		return PersistedData{}, false, err
	}
	if payload.Settings.AlertRules, err = readSQLiteAlertRulesTx(ctx, tx); err != nil {
		return PersistedData{}, false, err
	}
	if payload.Settings.TestCatalog, err = readSQLiteTestCatalogTx(ctx, tx); err != nil {
		return PersistedData{}, false, err
	}
	if payload.Profiles, err = readSQLiteProfilesTx(ctx, tx); err != nil {
		return PersistedData{}, false, err
	}
	if payload.Nodes, err = readSQLiteNodesTx(ctx, tx); err != nil {
		return PersistedData{}, false, err
	}
	if payload.OfflineSessions, err = readSQLiteOfflineSessionsTx(ctx, tx); err != nil {
		return PersistedData{}, false, err
	}
	if payload.Alerted, err = readSQLiteAlertedTx(ctx, tx); err != nil {
		return PersistedData{}, false, err
	}
	if payload.AlertStates, err = readSQLiteRuleAlertStatesTx(ctx, tx); err != nil {
		return PersistedData{}, false, err
	}
	if payload.PendingHistoryClear, payload.PendingHistoryDeletes, err = readSQLitePendingHistoryOpsTx(ctx, tx); err != nil {
		return PersistedData{}, false, err
	}
	if err := tx.Commit(); err != nil {
		return PersistedData{}, false, err
	}
	norm, err := normalizeLoadedPersistedData(payload)
	if err != nil {
		return PersistedData{}, false, err
	}
	return norm, true, nil
}

func readSQLiteSettingsTx(ctx context.Context, tx *sql.Tx, st *Settings) error {
	rows, err := tx.QueryContext(ctx, "SELECT key, value_json FROM settings")
	if err != nil {
		return err
	}
	defer func() { _ = rows.Close() }()
	for rows.Next() {
		var key, val string
		if err := rows.Scan(&key, &val); err != nil {
			return err
		}
		switch key {
		case "admin":
			var r sqliteAdminSettingsRow
			if err := strictUnmarshalJSON([]byte(val), &r); err != nil {
				return fmt.Errorf("decode settings.admin: %w", err)
			}
			st.AdminPath, st.AdminUser, st.AdminPass, st.BootstrapAdminPass = r.AdminPath, r.AdminUser, r.AdminPass, r.BootstrapAdminPass
			st.TurnstileSiteKey, st.TurnstileSecretKey = r.TurnstileSiteKey, r.TurnstileSecretKey
			st.TokenSalt, st.AuthToken = r.TokenSalt, r.AuthToken
			st.LoginFailLimit, st.LoginFailWindowSec, st.LoginLockSec = r.LoginFailLimit, r.LoginFailWindowSec, r.LoginLockSec
			st.AdminAuth = r.AdminAuth
		case "agent":
			var r sqliteAgentSettingsRow
			if err := strictUnmarshalJSON([]byte(val), &r); err != nil {
				return fmt.Errorf("decode settings.agent: %w", err)
			}
			st.AgentToken, st.AgentEndpoint = r.AgentToken, r.AgentEndpoint
		case "site":
			var r sqliteSiteSettingsRow
			if err := strictUnmarshalJSON([]byte(val), &r); err != nil {
				return fmt.Errorf("decode settings.site: %w", err)
			}
			st.PublicURL = r.PublicURL
			st.SiteTitle, st.SiteIcon, st.SiteBackgroundImage = r.SiteTitle, r.SiteIcon, r.SiteBackgroundImage
			st.HomeTitle, st.HomeSubtitle, st.Locale = r.HomeTitle, r.HomeSubtitle, r.Locale
			st.RegionGroupDisabled, st.ShowConsoleButton, st.ResourceHistoryDays = r.RegionGroupDisabled, r.ShowConsoleButton, r.ResourceHistoryDays
		case "groups":
			var r sqliteGroupsSettingsRow
			if err := strictUnmarshalJSON([]byte(val), &r); err != nil {
				return fmt.Errorf("decode settings.groups: %w", err)
			}
			st.Groups, st.GroupTree = r.Groups, r.GroupTree
		case "ai":
			var ai AISettings
			if err := strictUnmarshalJSON([]byte(val), &ai); err != nil {
				return fmt.Errorf("decode settings.ai: %w", err)
			}
			st.AISettings = ai
		case "alert_legacy":
			var r sqliteAlertLegacySettingsRow
			if err := strictUnmarshalJSON([]byte(val), &r); err != nil {
				return fmt.Errorf("decode settings.alert_legacy: %w", err)
			}
			st.AlertWebhook, st.AlertOfflineSec = r.AlertWebhook, r.AlertOfflineSec
			st.AlertTelegramToken, st.AlertTelegramUserIDs, st.AlertTelegramUserID = r.AlertTelegramToken, r.AlertTelegramUserIDs, r.AlertTelegramUserID
		}
	}
	return rows.Err()
}

func readSQLiteNotifyChannelsTx(ctx context.Context, tx *sql.Tx) ([]NotifyChannel, error) {
	rows, err := tx.QueryContext(ctx, "SELECT id, type, name, enabled, config_json, secrets_json, last_test_json FROM notify_channels ORDER BY position ASC")
	if err != nil {
		return nil, err
	}
	defer func() { _ = rows.Close() }()
	var out []NotifyChannel
	for rows.Next() {
		var ch NotifyChannel
		var chType string
		var enabled int
		var cfgJSON, secJSON, testJSON string
		if err := rows.Scan(&ch.ID, &chType, &ch.Name, &enabled, &cfgJSON, &secJSON, &testJSON); err != nil {
			return nil, err
		}
		ch.Type = NotifyChannelType(chType)
		ch.Enabled = enabled != 0
		if cfgJSON != "" && cfgJSON != "null" && cfgJSON != "{}" {
			if err := strictUnmarshalJSON([]byte(cfgJSON), &ch.Config); err != nil {
				return nil, fmt.Errorf("decode notify_channel config %s: %w", ch.ID, err)
			}
		}
		if secJSON != "" && secJSON != "null" && secJSON != "{}" {
			if err := strictUnmarshalJSON([]byte(secJSON), &ch.Secrets); err != nil {
				return nil, fmt.Errorf("decode notify_channel secrets %s: %w", ch.ID, err)
			}
		}
		if testJSON != "" && testJSON != "null" {
			var res ChannelTestResult
			if err := strictUnmarshalJSON([]byte(testJSON), &res); err != nil {
				return nil, fmt.Errorf("decode notify_channel last_test %s: %w", ch.ID, err)
			}
			ch.LastTest = &res
		}
		out = append(out, ch)
	}
	return out, rows.Err()
}

func readSQLiteAlertRulesTx(ctx context.Context, tx *sql.Tx) ([]AlertRule, error) {
	rows, err := tx.QueryContext(ctx, "SELECT rule_json FROM alert_rules ORDER BY position ASC")
	if err != nil {
		return nil, err
	}
	defer func() { _ = rows.Close() }()
	var out []AlertRule
	for rows.Next() {
		var raw string
		if err := rows.Scan(&raw); err != nil {
			return nil, err
		}
		var rule AlertRule
		if err := strictUnmarshalJSON([]byte(raw), &rule); err != nil {
			return nil, fmt.Errorf("decode alert_rule: %w", err)
		}
		out = append(out, rule)
	}
	return out, rows.Err()
}

func readSQLiteTestCatalogTx(ctx context.Context, tx *sql.Tx) ([]TestCatalogItem, error) {
	rows, err := tx.QueryContext(ctx, "SELECT id, name, type, host, port, interval_sec, scope_json FROM test_catalog ORDER BY position ASC")
	if err != nil {
		return nil, err
	}
	defer func() { _ = rows.Close() }()
	var out []TestCatalogItem
	for rows.Next() {
		var it TestCatalogItem
		var scopeJSON string
		if err := rows.Scan(&it.ID, &it.Name, &it.Type, &it.Host, &it.Port, &it.IntervalSec, &scopeJSON); err != nil {
			return nil, err
		}
		if scopeJSON != "" && scopeJSON != "null" {
			var sc AlertScope
			if err := strictUnmarshalJSON([]byte(scopeJSON), &sc); err != nil {
				return nil, fmt.Errorf("decode test_catalog scope %s: %w", it.ID, err)
			}
			it.Scope = &sc
		}
		out = append(out, it)
	}
	return out, rows.Err()
}

func readSQLiteProfilesTx(ctx context.Context, tx *sql.Tx) (map[string]*NodeProfile, error) {
	rows, err := tx.QueryContext(ctx, "SELECT node_id, server_id, agent_auth_token, profile_json FROM node_profiles")
	if err != nil {
		return nil, err
	}
	defer func() { _ = rows.Close() }()
	out := map[string]*NodeProfile{}
	for rows.Next() {
		var nodeID, colServerID, colAgentToken, raw string
		if err := rows.Scan(&nodeID, &colServerID, &colAgentToken, &raw); err != nil {
			return nil, err
		}
		var p NodeProfile
		if err := strictUnmarshalJSON([]byte(raw), &p); err != nil {
			return nil, fmt.Errorf("decode node_profile %s: %w", nodeID, err)
		}
		if strings.TrimSpace(colServerID) == "" && strings.TrimSpace(p.ServerID) != "" {
			p.ServerID = ""
		}
		if strings.TrimSpace(colAgentToken) == "" && strings.TrimSpace(p.AgentAuthToken) != "" {
			p.AgentAuthToken = ""
		}
		out[nodeID] = &p
	}
	return out, rows.Err()
}

func readSQLiteNodesTx(ctx context.Context, tx *sql.Tx) (map[string]NodeState, error) {
	rows, err := tx.QueryContext(ctx, "SELECT node_id, state_json FROM node_states")
	if err != nil {
		return nil, err
	}
	defer func() { _ = rows.Close() }()
	out := map[string]NodeState{}
	for rows.Next() {
		var nodeID, raw string
		if err := rows.Scan(&nodeID, &raw); err != nil {
			return nil, err
		}
		var ns NodeState
		if err := strictUnmarshalJSON([]byte(raw), &ns); err != nil {
			return nil, fmt.Errorf("decode node_state %s: %w", nodeID, err)
		}
		out[nodeID] = ns
	}
	return out, rows.Err()
}

func readSQLiteOfflineSessionsTx(ctx context.Context, tx *sql.Tx) (map[string]OfflineSessionState, error) {
	rows, err := tx.QueryContext(ctx, "SELECT node_id, session_json FROM offline_sessions")
	if err != nil {
		return nil, err
	}
	defer func() { _ = rows.Close() }()
	out := map[string]OfflineSessionState{}
	for rows.Next() {
		var nodeID, raw string
		if err := rows.Scan(&nodeID, &raw); err != nil {
			return nil, err
		}
		var sess OfflineSessionState
		if err := strictUnmarshalJSON([]byte(raw), &sess); err != nil {
			return nil, fmt.Errorf("decode offline_session %s: %w", nodeID, err)
		}
		out[nodeID] = sess
	}
	return out, rows.Err()
}

func readSQLiteAlertedTx(ctx context.Context, tx *sql.Tx) (map[string]AlertedState, error) {
	rows, err := tx.QueryContext(ctx, "SELECT node_id, alerted_json FROM alerted_nodes")
	if err != nil {
		return nil, err
	}
	defer func() { _ = rows.Close() }()
	out := map[string]AlertedState{}
	for rows.Next() {
		var nodeID, raw string
		if err := rows.Scan(&nodeID, &raw); err != nil {
			return nil, err
		}
		var st AlertedState
		if err := strictUnmarshalJSON([]byte(raw), &st); err != nil {
			return nil, fmt.Errorf("decode alerted_node %s: %w", nodeID, err)
		}
		out[nodeID] = st
	}
	return out, rows.Err()
}

func readSQLiteRuleAlertStatesTx(ctx context.Context, tx *sql.Tx) (map[string]RuleAlertState, error) {
	rows, err := tx.QueryContext(ctx, "SELECT state_key, state_json FROM rule_alert_states")
	if err != nil {
		return nil, err
	}
	defer func() { _ = rows.Close() }()
	out := map[string]RuleAlertState{}
	for rows.Next() {
		var key, raw string
		if err := rows.Scan(&key, &raw); err != nil {
			return nil, err
		}
		var st RuleAlertState
		if err := strictUnmarshalJSON([]byte(raw), &st); err != nil {
			return nil, fmt.Errorf("decode rule_alert_state %s: %w", key, err)
		}
		out[key] = st
	}
	return out, rows.Err()
}

func readSQLitePendingHistoryOpsTx(ctx context.Context, tx *sql.Tx) (bool, []string, error) {
	rows, err := tx.QueryContext(ctx, "SELECT op_key FROM pending_history_ops ORDER BY op_key ASC")
	if err != nil {
		return false, nil, err
	}
	defer func() { _ = rows.Close() }()
	var clearAll bool
	var deletes []string
	for rows.Next() {
		var key string
		if err := rows.Scan(&key); err != nil {
			return false, nil, err
		}
		if key == pendingClearAllOpKey {
			clearAll = true
		} else if id, ok := strings.CutPrefix(key, pendingNodeDeleteOpPrefix); ok && id != "" {
			deletes = append(deletes, id)
		}
	}
	return clearAll, deletes, rows.Err()
}

func saveSQLitePersistedData(path string, reusedDB *sql.DB, payload PersistedData) error {
	db := reusedDB
	if db == nil {
		var err error
		db, err = openSQLiteStateDB(path, true)
		if err != nil {
			return err
		}
		defer func() { _ = closeSQLiteStateDB(db) }()
	}
	ctx := context.Background()
	if err := ensureSQLiteSchema(ctx, db); err != nil {
		return err
	}
	tx, err := db.BeginTx(ctx, nil)
	if err != nil {
		return err
	}
	defer func() { _ = tx.Rollback() }()

	now := time.Now().Unix()
	if err := writeSQLiteSettingsTx(ctx, tx, payload.Settings, now); err != nil {
		return err
	}
	if err := writeSQLiteNotifyChannelsTx(ctx, tx, payload.Settings.NotifyChannels); err != nil {
		return err
	}
	if err := writeSQLiteAlertRulesTx(ctx, tx, payload.Settings.AlertRules); err != nil {
		return err
	}
	if err := writeSQLiteTestCatalogTx(ctx, tx, payload.Settings.TestCatalog); err != nil {
		return err
	}
	if err := writeSQLiteProfilesTx(ctx, tx, payload.Profiles); err != nil {
		return err
	}
	if err := writeSQLiteNodesTx(ctx, tx, payload.Nodes); err != nil {
		return err
	}
	if err := writeSQLiteOfflineSessionsTx(ctx, tx, payload.OfflineSessions); err != nil {
		return err
	}
	if err := writeSQLiteAlertedTx(ctx, tx, payload.Alerted); err != nil {
		return err
	}
	if err := writeSQLiteRuleAlertStatesTx(ctx, tx, payload.AlertStates); err != nil {
		return err
	}
	if err := writeSQLitePendingHistoryOpsTx(ctx, tx, payload.PendingHistoryClear, payload.PendingHistoryDeletes, now); err != nil {
		return err
	}
	return tx.Commit()
}

func writeSQLiteSettingsTx(ctx context.Context, tx *sql.Tx, st Settings, now int64) error {
	entries := []struct {
		key string
		val any
	}{
		{"admin", sqliteAdminSettingsRow{
			AdminPath: st.AdminPath, AdminUser: st.AdminUser, AdminPass: st.AdminPass,
			BootstrapAdminPass: st.BootstrapAdminPass,
			TurnstileSiteKey:   st.TurnstileSiteKey, TurnstileSecretKey: st.TurnstileSecretKey,
			TokenSalt: st.TokenSalt, AuthToken: st.AuthToken,
			LoginFailLimit: st.LoginFailLimit, LoginFailWindowSec: st.LoginFailWindowSec, LoginLockSec: st.LoginLockSec,
			AdminAuth: st.AdminAuth,
		}},
		{"agent", sqliteAgentSettingsRow{
			AgentToken: st.AgentToken, AgentEndpoint: st.AgentEndpoint,
		}},
		{"site", sqliteSiteSettingsRow{
			PublicURL: st.PublicURL, SiteTitle: st.SiteTitle, SiteIcon: st.SiteIcon, SiteBackgroundImage: st.SiteBackgroundImage,
			HomeTitle: st.HomeTitle, HomeSubtitle: st.HomeSubtitle, Locale: st.Locale,
			RegionGroupDisabled: st.RegionGroupDisabled, ShowConsoleButton: st.ShowConsoleButton,
			ResourceHistoryDays: st.ResourceHistoryDays,
		}},
		{"groups", sqliteGroupsSettingsRow{
			Groups: st.Groups, GroupTree: st.GroupTree,
		}},
		{"ai", st.AISettings},
		{"alert_legacy", sqliteAlertLegacySettingsRow{
			AlertWebhook: st.AlertWebhook, AlertOfflineSec: st.AlertOfflineSec,
			AlertTelegramToken: st.AlertTelegramToken, AlertTelegramUserIDs: st.AlertTelegramUserIDs,
			AlertTelegramUserID: st.AlertTelegramUserID,
		}},
	}
	for _, entry := range entries {
		raw, err := json.Marshal(entry.val)
		if err != nil {
			return fmt.Errorf("marshal settings.%s: %w", entry.key, err)
		}
		if _, err := tx.ExecContext(ctx,
			"INSERT OR REPLACE INTO settings(key, value_json, updated_at) VALUES (?, ?, ?)",
			entry.key, string(raw), now,
		); err != nil {
			return err
		}
	}
	return nil
}

func writeSQLiteNotifyChannelsTx(ctx context.Context, tx *sql.Tx, channels []NotifyChannel) error {
	if _, err := tx.ExecContext(ctx, "DELETE FROM notify_channels"); err != nil {
		return err
	}
	if len(channels) == 0 {
		return nil
	}
	stmt, err := tx.PrepareContext(ctx,
		"INSERT INTO notify_channels(position, id, type, name, enabled, config_json, secrets_json, last_test_json) VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
	)
	if err != nil {
		return err
	}
	defer func() { _ = stmt.Close() }()
	for i, ch := range channels {
		cfgRaw, err := marshalNullableJSON(ch.Config, "{}")
		if err != nil {
			return err
		}
		secRaw, err := marshalNullableJSON(ch.Secrets, "{}")
		if err != nil {
			return err
		}
		testRaw := "null"
		if ch.LastTest != nil {
			b, err := json.Marshal(ch.LastTest)
			if err != nil {
				return err
			}
			testRaw = string(b)
		}
		if _, err := stmt.ExecContext(ctx, i, ch.ID, string(ch.Type), ch.Name, boolToInt(ch.Enabled), cfgRaw, secRaw, testRaw); err != nil {
			return err
		}
	}
	return nil
}

func writeSQLiteAlertRulesTx(ctx context.Context, tx *sql.Tx, rules []AlertRule) error {
	if _, err := tx.ExecContext(ctx, "DELETE FROM alert_rules"); err != nil {
		return err
	}
	if len(rules) == 0 {
		return nil
	}
	stmt, err := tx.PrepareContext(ctx,
		"INSERT INTO alert_rules(position, id, name, metric, enabled, rule_json) VALUES (?, ?, ?, ?, ?, ?)",
	)
	if err != nil {
		return err
	}
	defer func() { _ = stmt.Close() }()
	for i, r := range rules {
		raw, err := json.Marshal(r)
		if err != nil {
			return err
		}
		if _, err := stmt.ExecContext(ctx, i, r.ID, r.Name, string(r.Metric), boolToInt(r.Enabled), string(raw)); err != nil {
			return err
		}
	}
	return nil
}

func writeSQLiteTestCatalogTx(ctx context.Context, tx *sql.Tx, items []TestCatalogItem) error {
	if _, err := tx.ExecContext(ctx, "DELETE FROM test_catalog"); err != nil {
		return err
	}
	if len(items) == 0 {
		return nil
	}
	stmt, err := tx.PrepareContext(ctx,
		"INSERT INTO test_catalog(position, id, name, type, host, port, interval_sec, scope_json) VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
	)
	if err != nil {
		return err
	}
	defer func() { _ = stmt.Close() }()
	for i, it := range items {
		scopeRaw := "null"
		if it.Scope != nil {
			b, err := json.Marshal(it.Scope)
			if err != nil {
				return err
			}
			scopeRaw = string(b)
		}
		if _, err := stmt.ExecContext(ctx, i, it.ID, it.Name, it.Type, it.Host, it.Port, it.IntervalSec, scopeRaw); err != nil {
			return err
		}
	}
	return nil
}

func writeSQLiteProfilesTx(ctx context.Context, tx *sql.Tx, profiles map[string]*NodeProfile) error {
	if _, err := tx.ExecContext(ctx, "DELETE FROM node_profiles"); err != nil {
		return err
	}
	if len(profiles) == 0 {
		return nil
	}
	stmt, err := tx.PrepareContext(ctx,
		"INSERT INTO node_profiles(node_id, server_id, alias, primary_group, region, agent_auth_token, alert_enabled, expire_at, traffic_limit_bytes, updated_at, profile_json) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
	)
	if err != nil {
		return err
	}
	defer func() { _ = stmt.Close() }()
	for _, id := range slices.Sorted(maps.Keys(profiles)) {
		p := profiles[id]
		if p == nil {
			continue
		}
		raw, err := json.Marshal(p)
		if err != nil {
			return err
		}
		var alertVal any
		if p.AlertEnabled != nil {
			alertVal = boolToInt(*p.AlertEnabled)
		}
		limitInt64 := int64(min(p.TrafficLimitBytes, uint64(math.MaxInt64)))
		if _, err := stmt.ExecContext(ctx, id, p.ServerID, p.Alias, p.Group, p.Region, p.AgentAuthToken, alertVal, p.ExpireAt, limitInt64, p.UpdatedAt, string(raw)); err != nil {
			return err
		}
	}
	return nil
}

func writeSQLiteNodesTx(ctx context.Context, tx *sql.Tx, nodes map[string]NodeState) error {
	if _, err := tx.ExecContext(ctx, "DELETE FROM node_states"); err != nil {
		return err
	}
	if len(nodes) == 0 {
		return nil
	}
	stmt, err := tx.PrepareContext(ctx,
		"INSERT INTO node_states(node_id, hostname, os, arch, first_seen_unix, last_seen_unix, state_json) VALUES (?, ?, ?, ?, ?, ?, ?)",
	)
	if err != nil {
		return err
	}
	defer func() { _ = stmt.Close() }()
	for _, id := range slices.Sorted(maps.Keys(nodes)) {
		ns := nodes[id]
		raw, err := json.Marshal(ns)
		if err != nil {
			return err
		}
		if _, err := stmt.ExecContext(ctx, id, cmp.Or(ns.Stats.Hostname, ns.Stats.NodeName), ns.Stats.OS, ns.Stats.Arch, sqliteSafeUnix(ns.FirstSeen), sqliteSafeUnix(ns.LastSeen), string(raw)); err != nil {
			return err
		}
	}
	return nil
}

func writeSQLiteOfflineSessionsTx(ctx context.Context, tx *sql.Tx, sessions map[string]OfflineSessionState) error {
	if _, err := tx.ExecContext(ctx, "DELETE FROM offline_sessions"); err != nil {
		return err
	}
	if len(sessions) == 0 {
		return nil
	}
	stmt, err := tx.PrepareContext(ctx, "INSERT INTO offline_sessions(node_id, started_at, session_json) VALUES (?, ?, ?)")
	if err != nil {
		return err
	}
	defer func() { _ = stmt.Close() }()
	for _, id := range slices.Sorted(maps.Keys(sessions)) {
		sess := sessions[id]
		raw, err := json.Marshal(sess)
		if err != nil {
			return err
		}
		if _, err := stmt.ExecContext(ctx, id, sess.StartedAt, string(raw)); err != nil {
			return err
		}
	}
	return nil
}

func writeSQLiteAlertedTx(ctx context.Context, tx *sql.Tx, alerted map[string]AlertedState) error {
	if _, err := tx.ExecContext(ctx, "DELETE FROM alerted_nodes"); err != nil {
		return err
	}
	if len(alerted) == 0 {
		return nil
	}
	stmt, err := tx.PrepareContext(ctx, "INSERT INTO alerted_nodes(node_id, offline_since, retry_count, next_retry_at, alerted_json) VALUES (?, ?, ?, ?, ?)")
	if err != nil {
		return err
	}
	defer func() { _ = stmt.Close() }()
	for _, id := range slices.Sorted(maps.Keys(alerted)) {
		st := alerted[id]
		raw, err := json.Marshal(st)
		if err != nil {
			return err
		}
		if _, err := stmt.ExecContext(ctx, id, sqliteSafeUnix(st.OfflineSince), st.RetryCount, sqliteSafeUnix(st.NextRetryAt), string(raw)); err != nil {
			return err
		}
	}
	return nil
}

func writeSQLiteRuleAlertStatesTx(ctx context.Context, tx *sql.Tx, states map[string]RuleAlertState) error {
	if _, err := tx.ExecContext(ctx, "DELETE FROM rule_alert_states"); err != nil {
		return err
	}
	if len(states) == 0 {
		return nil
	}
	stmt, err := tx.PrepareContext(ctx, "INSERT INTO rule_alert_states(state_key, node_id, rule_id, state, started_at, state_json) VALUES (?, ?, ?, ?, ?, ?)")
	if err != nil {
		return err
	}
	defer func() { _ = stmt.Close() }()
	for _, key := range slices.Sorted(maps.Keys(states)) {
		st := states[key]
		raw, err := json.Marshal(st)
		if err != nil {
			return err
		}
		nodeID, ruleID, _ := parseRuleStateKey(key)
		if _, err := stmt.ExecContext(ctx, key, nodeID, ruleID, st.State, sqliteSafeUnix(st.FiringSince), string(raw)); err != nil {
			return err
		}
	}
	return nil
}

func writeSQLitePendingHistoryOpsTx(ctx context.Context, tx *sql.Tx, clearAll bool, deletes []string, now int64) error {
	if _, err := tx.ExecContext(ctx, "DELETE FROM pending_history_ops"); err != nil {
		return err
	}
	if !clearAll && len(deletes) == 0 {
		return nil
	}
	stmt, err := tx.PrepareContext(ctx, "INSERT OR REPLACE INTO pending_history_ops(op_key, created_at) VALUES (?, ?)")
	if err != nil {
		return err
	}
	defer func() { _ = stmt.Close() }()
	if clearAll {
		if _, err := stmt.ExecContext(ctx, pendingClearAllOpKey, now); err != nil {
			return err
		}
		return nil
	}
	for _, id := range deletes {
		if tid := strings.TrimSpace(id); tid != "" {
			if _, err := stmt.ExecContext(ctx, pendingNodeDeleteOpPrefix+tid, now); err != nil {
				return err
			}
		}
	}
	return nil
}

func marshalNullableJSON(v any, empty string) (string, error) {
	if v == nil {
		return empty, nil
	}
	b, err := json.Marshal(v)
	if err != nil {
		return "", err
	}
	if string(b) == "null" {
		return empty, nil
	}
	return string(b), nil
}

func boolToInt(b bool) int {
	if b {
		return 1
	}
	return 0
}

func normalizeLoadedPersistedData(payload PersistedData) (PersistedData, error) {
	payload.Nodes = normalizeNodeIDMap("nodes", payload.Nodes)
	for id, node := range payload.Nodes {
		node.Stats.NodeID = id
		payload.Nodes[id] = node
	}
	payload.OfflineSessions = normalizeNodeIDMap("offline_sessions", payload.OfflineSessions)
	payload.Alerted = normalizeNodeIDMap("alerted", payload.Alerted)
	payload.AlertStates = normalizeAlertStates(payload.AlertStates)
	payload.Settings.NotifyChannels = dedupNotifyChannelsByID(payload.Settings.NotifyChannels)
	payload.Settings.AlertRules = dedupAlertRulesByID(payload.Settings.AlertRules)
	payload.Settings.TestCatalog = dedupTestCatalogByID(payload.Settings.TestCatalog)
	if len(payload.Settings.GroupTree) == 0 && len(payload.Settings.Groups) > 0 {
		payload.Settings.GroupTree = buildGroupTree(payload.Settings.Groups)
		payload.Settings.Groups = flattenGroupTree(payload.Settings.GroupTree)
	} else if len(payload.Settings.GroupTree) > 0 {
		payload.Settings.GroupTree = normalizeGroupTree(payload.Settings.GroupTree)
		payload.Settings.Groups = flattenGroupTree(payload.Settings.GroupTree)
	}
	var err error
	if payload.Profiles, err = (&Store{settings: cloneSettings(payload.Settings), nodes: payload.Nodes}).normalizeProfilesForImportLocked(normalizeNodeIDMap("profiles", payload.Profiles), nil); err != nil {
		return PersistedData{}, err
	}
	dedupProfileAgentAuthTokens(payload.Profiles)
	if payload.PendingHistoryClear || len(payload.PendingHistoryDeletes) == 0 {
		payload.PendingHistoryDeletes = nil
		return payload, nil
	}
	seen := map[string]struct{}{}
	out := scFilterMap(payload.PendingHistoryDeletes, func(raw string) (string, bool) {
		id, err := history.NormalizeNodeID(raw)
		if err != nil || id == "" {
			log.Printf("忽略 pending_history_deletes 中非法的节点 ID: %q", raw)
			return "", false
		}
		return id, scOnce(seen, id)
	})
	sort.Strings(out)
	payload.PendingHistoryDeletes = out
	return payload, nil
}
