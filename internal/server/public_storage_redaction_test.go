package server

import (
	"bytes"
	"encoding/json"
	"fmt"
	"io/fs"
	"math"
	"net/http"
	"net/http/httptest"
	"path/filepath"
	"slices"
	"strings"
	"testing"
	"time"

	"vitals/internal/metrics"

	"github.com/gorilla/websocket"
)

func testMultiDiskStats(nodeID string, now time.Time) metrics.NodeStats {
	poh0, r0, w0 := uint64(1200), uint64(1000), uint64(2000)
	poh1, r1, w1 := uint64(3400), uint64(5000), uint64(6000)
	poh2, r2, w2 := uint64(5600), uint64(3000), uint64(4000)
	return metrics.NodeStats{
		NodeID:               nodeID,
		NodeName:             "storage-node",
		Hostname:             "storage-host",
		OS:                   "Debian 12",
		Arch:                 "amd64",
		StaticInfo:           true,
		StaticUpdatedAt:      now.Unix(),
		Timestamp:            now.Unix(),
		DiskType:             "NVMe",
		DiskDetailsCollected: true,
		DiskDetailsUpdatedAt: now.Unix(),
		Disk: []metrics.DiskPartition{
			{Device: "/dev/nvme0n1p1", Mountpoint: "/", Fstype: "ext4", Total: 1000e9, Used: 300e9, Free: 700e9, UsedPercent: 30},
			{Device: "nas.internal:/export/vault", Mountpoint: "/mnt/secret-nas", Fstype: "nfs4", Total: 4000e9, Used: 2500e9, Free: 1500e9, UsedPercent: 62.5},
			{Device: "rclone:crypt", Mountpoint: "Z:", Fstype: "fuse.rclone", Total: 2000e9, Used: 500e9, Free: 1500e9, UsedPercent: 25},
		},
		DiskIO: metrics.DiskIO{
			ReadBytes:        9000,
			WriteBytes:       12000,
			ReadBytesPerSec:  900,
			WriteBytesPerSec: 1200,
		},
		DiskDetails: []metrics.DiskDevice{
			{
				Name: "nvme0n1", Model: "Samsung 990 PRO", Type: "NVMe", System: true,
				Total: 1000e9, Used: 300e9, Free: 700e9, UsedPercent: 30,
				PowerOnHours: &poh0, ReadBytes: &r0, WriteBytes: &w0,
				ReadBytesPerSec: 100, WriteBytesPerSec: 200,
			},
			{
				Name: "/mnt/secret-nas", Model: "Synology Vault", Type: "Network",
				Total: 4000e9, Used: 2500e9, Free: 1500e9, UsedPercent: 62.5,
				PowerOnHours: &poh1, ReadBytes: &r1, WriteBytes: &w1,
				ReadBytesPerSec: 500, WriteBytesPerSec: 600,
			},
			{
				Name: "Z:", Model: "", Type: "Cloud",
				Total: 2000e9, Used: 500e9, Free: 1500e9, UsedPercent: 25,
				PowerOnHours: &poh2, ReadBytes: &r2, WriteBytes: &w2,
				ReadBytesPerSec: 300, WriteBytesPerSec: 400,
			},
		},
	}
}

func assertNoSensitiveStorageLeaks(t *testing.T, label string, rawJSON []byte) {
	t.Helper()
	payload := string(rawJSON)
	for _, secret := range []string{
		"/dev/nvme0n1p1",
		"nas.internal:/export/vault",
		"/mnt/secret-nas",
		"rclone:crypt",
		"fuse.rclone",
		"ext4",
		"nfs4",
		`"Z:"`,
		`"hidden_disks"`,
		`"/mnt/`,
	} {
		if strings.Contains(payload, secret) {
			t.Fatalf("%s leaked sensitive storage token %q in payload: %s", label, secret, payload)
		}
	}
}

func assertPublicShallowDeepJSONParity(t *testing.T, label string, view NodeView) {
	t.Helper()
	shallow := scPublicNodeView(view, true)
	deep := scPublicNodeView(view, false)
	rawShallow, err := json.Marshal(shallow)
	if err != nil {
		t.Fatalf("%s marshal shallow: %v", label, err)
	}
	rawDeep, err := json.Marshal(deep)
	if err != nil {
		t.Fatalf("%s marshal deep: %v", label, err)
	}
	if !bytes.Equal(rawShallow, rawDeep) {
		t.Fatalf("%s shallow vs deep JSON mismatch:\nshallow=%s\ndeep=%s", label, rawShallow, rawDeep)
	}
}

func TestPublicStorageRedactionAndNonAliasingAcrossAllSurfaces(t *testing.T) {
	store := newTestStore(t)
	now := time.Now().Truncate(time.Second)
	const nodeID = "node-storage-1"
	if _, _, err := store.updateNodeStats(testMultiDiskStats(nodeID, now)); err != nil {
		t.Fatalf("updateNodeStats: %v", err)
	}

	// Hide nothing initially; public view must still redact mount paths & collapse partitions.
	pubSnap := store.Snapshot()
	adminSnap := store.AdminSnapshot()
	if len(pubSnap) != 1 || len(adminSnap) != 1 {
		t.Fatalf("expected 1 node in snapshots, pub=%d admin=%d", len(pubSnap), len(adminSnap))
	}
	assertPublicShallowDeepJSONParity(t, "unhidden", adminSnap[0])

	pubRaw, err := json.Marshal(pubSnap)
	if err != nil {
		t.Fatalf("marshal pubSnap: %v", err)
	}
	assertNoSensitiveStorageLeaks(t, "Store.Snapshot()", pubRaw)

	pv := pubSnap[0]
	if pv.HiddenDisks != nil {
		t.Fatalf("expected nil HiddenDisks in public snapshot, got %v", pv.HiddenDisks)
	}
	if len(pv.Stats.Disk) != 1 {
		t.Fatalf("expected 1 anonymized aggregate partition, got %d: %+v", len(pv.Stats.Disk), pv.Stats.Disk)
	}
	agg := pv.Stats.Disk[0]
	if agg.Device != "" || agg.Mountpoint != "" || agg.Fstype != "" {
		t.Fatalf("expected stripped Device/Mountpoint/Fstype, got %+v", agg)
	}
	if agg.Total != 7000e9 || agg.Used != 3300e9 || agg.Free != 3700e9 {
		t.Fatalf("unexpected aggregate partition totals: %+v", agg)
	}
	wantPct := float64(3300e9) / float64(7000e9) * 100
	if math.Abs(agg.UsedPercent-wantPct) > 1e-6 {
		t.Fatalf("aggregate UsedPercent=%v want %v", agg.UsedPercent, wantPct)
	}
	if len(pv.Stats.DiskDetails) != 3 {
		t.Fatalf("expected 3 visible DiskDetails, got %d", len(pv.Stats.DiskDetails))
	}
	if pv.Stats.DiskDetails[0].Name != "nvme0n1" || pv.Stats.DiskDetails[0].Model != "Samsung 990 PRO" {
		t.Fatalf("safe disk name altered: %+v", pv.Stats.DiskDetails[0])
	}
	if pv.Stats.DiskDetails[1].Name != "" || pv.Stats.DiskDetails[1].Model != "Synology Vault" {
		t.Fatalf("expected path-like name cleared when Model non-empty, got %+v", pv.Stats.DiskDetails[1])
	}
	if pv.Stats.DiskDetails[2].Name != "Disk 3" || pv.Stats.DiskDetails[2].Type != "HDD" {
		t.Fatalf("expected path-like name redacted to Disk 3 and Cloud->HDD, got %+v", pv.Stats.DiskDetails[2])
	}

	// Mutating pointers in public Snapshot must never mutate AdminSnapshot.
	*pv.Stats.DiskDetails[0].PowerOnHours = 999999
	*pv.Stats.DiskDetails[0].ReadBytes = 999999
	if got := store.AdminSnapshot()[0]; *got.Stats.DiskDetails[0].PowerOnHours != 1200 || *got.Stats.DiskDetails[0].ReadBytes != 1000 {
		t.Fatalf("public Snapshot pointer mutation leaked into AdminSnapshot: %+v", got.Stats.DiskDetails[0])
	}

	// Set HiddenDisks and test HTTP /api/v1/public/snapshot, /api/v1/admin/nodes, AND scRebuildCacheLocked WS cache!
	hidden := []string{"/mnt/secret-nas"}
	if _, ok, err := store.UpdateProfile(nodeID, NodeProfileUpdate{HiddenDisks: &hidden}); err != nil || !ok {
		t.Fatalf("UpdateProfile HiddenDisks: ok=%v err=%v", ok, err)
	}

	// Verify WS cache rebuild (scRebuildCacheLocked calls scPublicNodeView(v, true) then marshals v for admin e.raw[1]).
	res := store.scTickInspect(now, now, true, true, 0, 0, false, false)
	defer res.publicBuf.release()
	defer res.adminBuf.release()

	var pubCacheBytes, admCacheBytes bytes.Buffer
	if err := res.publicBuf.writeTo(&pubCacheBytes); err != nil {
		t.Fatalf("publicBuf.writeTo: %v", err)
	}
	if err := res.adminBuf.writeTo(&admCacheBytes); err != nil {
		t.Fatalf("adminBuf.writeTo: %v", err)
	}
	assertNoSensitiveStorageLeaks(t, "WS public cache", pubCacheBytes.Bytes())

	var pubCacheSnap, admCacheSnap Snapshot
	if err := json.Unmarshal(pubCacheBytes.Bytes(), &pubCacheSnap); err != nil {
		t.Fatalf("unmarshal pub cache: %v", err)
	}
	if err := json.Unmarshal(admCacheBytes.Bytes(), &admCacheSnap); err != nil {
		t.Fatalf("unmarshal admin cache: %v", err)
	}
	if len(pubCacheSnap.Nodes) != 1 || len(admCacheSnap.Nodes) != 1 {
		t.Fatalf("unexpected cached node counts pub=%d adm=%d", len(pubCacheSnap.Nodes), len(admCacheSnap.Nodes))
	}

	// Admin WS cache MUST still retain unredacted Disk, DiskDetails, and HiddenDisks (proving zero slice-aliasing!).
	admNode := admCacheSnap.Nodes[0]
	if len(admNode.Stats.Disk) != 3 || admNode.Stats.Disk[1].Mountpoint != "/mnt/secret-nas" || admNode.Stats.Disk[1].Fstype != "nfs4" {
		t.Fatalf("admin WS cache Disk corrupted by public redaction aliasing: %+v", admNode.Stats.Disk)
	}
	if len(admNode.Stats.DiskDetails) != 3 || admNode.Stats.DiskDetails[1].Name != "/mnt/secret-nas" || admNode.Stats.DiskDetails[2].Name != "Z:" || admNode.Stats.DiskDetails[2].Type != "Cloud" {
		t.Fatalf("admin WS cache DiskDetails corrupted by public redaction aliasing: %+v", admNode.Stats.DiskDetails)
	}
	if !slices.Equal(admNode.HiddenDisks, []string{"/mnt/secret-nas"}) {
		t.Fatalf("admin WS cache missing HiddenDisks: %+v", admNode.HiddenDisks)
	}

	// Verify HTTP endpoints /api/v1/public/snapshot, /api/v1/admin/nodes, and PUT /api/v1/admin/nodes/{id} as well.
	store.mu.Lock()
	if strings.TrimSpace(store.settings.AdminUser) == "" {
		store.settings.AdminUser = "admin"
	}
	if strings.TrimSpace(store.settings.TokenSalt) == "" {
		store.settings.TokenSalt = "test-token-salt"
	}
	adminUser, tokenSalt := store.settings.AdminUser, store.settings.TokenSalt
	store.mu.Unlock()

	hub := &Hub{clients: make(map[*websocket.Conn]*hubClient)}
	webRoot, err := fs.Sub(webFS, "web")
	if err != nil {
		t.Fatalf("fs.Sub: %v", err)
	}
	cfg := Config{AdminUser: adminUser, AdminPath: "/admin", JWTSecret: "test-jwt-secret"}
	pubMux, adminMux, err := newRouteMuxes(routeDeps{cfg: cfg, store: store, hub: hub, webRoot: webRoot})
	if err != nil {
		t.Fatalf("newRouteMuxes: %v", err)
	}
	tok, _, err := generateToken(cfg.JWTSecret, adminUser, tokenSalt)
	if err != nil {
		t.Fatalf("generateToken: %v", err)
	}

	pubRec := httptest.NewRecorder()
	pubMux.ServeHTTP(pubRec, httptest.NewRequest(http.MethodGet, "/api/v1/public/snapshot", nil))
	if pubRec.Code != http.StatusOK {
		t.Fatalf("GET /api/v1/public/snapshot status=%d", pubRec.Code)
	}
	assertNoSensitiveStorageLeaks(t, "HTTP /api/v1/public/snapshot", pubRec.Body.Bytes())

	admReq := httptest.NewRequest(http.MethodGet, "/api/v1/admin/nodes", nil)
	admReq.Header.Set("Authorization", "Bearer "+tok)
	admRec := httptest.NewRecorder()
	adminMux.ServeHTTP(admRec, admReq)
	if admRec.Code != http.StatusOK {
		t.Fatalf("GET /api/v1/admin/nodes status=%d body=%s", admRec.Code, admRec.Body.String())
	}
	var httpAdmSnap Snapshot
	if err := json.Unmarshal(admRec.Body.Bytes(), &httpAdmSnap); err != nil {
		t.Fatalf("unmarshal HTTP admin snapshot: %v", err)
	}
	if len(httpAdmSnap.Nodes) != 1 || len(httpAdmSnap.Nodes[0].Stats.Disk) != 3 || !slices.Equal(httpAdmSnap.Nodes[0].HiddenDisks, []string{"/mnt/secret-nas"}) {
		t.Fatalf("HTTP /api/v1/admin/nodes lost admin disk data: %+v", httpAdmSnap.Nodes)
	}

	// Update hidden_disks via HTTP PUT /api/v1/admin/nodes/{id} and verify public HTTP snapshot reflects it immediately.
	putReq := httptest.NewRequest(http.MethodPut, "/api/v1/admin/nodes/"+nodeID, strings.NewReader(`{"hidden_disks":["nvme0n1","z:"]}`))
	putReq.Header.Set("Authorization", "Bearer "+tok)
	putReq.Header.Set("Content-Type", "application/json")
	putRec := httptest.NewRecorder()
	adminMux.ServeHTTP(putRec, putReq)
	if putRec.Code != http.StatusOK {
		t.Fatalf("PUT /api/v1/admin/nodes/%s status=%d body=%s", nodeID, putRec.Code, putRec.Body.String())
	}
	pubRec2 := httptest.NewRecorder()
	pubMux.ServeHTTP(pubRec2, httptest.NewRequest(http.MethodGet, "/api/v1/public/snapshot", nil))
	if pubRec2.Code != http.StatusOK {
		t.Fatalf("GET /api/v1/public/snapshot after PUT status=%d", pubRec2.Code)
	}
	assertNoSensitiveStorageLeaks(t, "HTTP /api/v1/public/snapshot after PUT", pubRec2.Body.Bytes())
	var pubSnap2 Snapshot
	if err := json.Unmarshal(pubRec2.Body.Bytes(), &pubSnap2); err != nil {
		t.Fatalf("unmarshal pubSnap2: %v", err)
	}
	if len(pubSnap2.Nodes) != 1 || len(pubSnap2.Nodes[0].Stats.DiskDetails) != 1 || pubSnap2.Nodes[0].Stats.DiskDetails[0].Model != "Synology Vault" {
		t.Fatalf("HTTP public snapshot after PUT hidden_disks mismatch: %+v", pubSnap2.Nodes)
	}
}

func TestPublicPerDiskHidingMultiDiskAndCacheInvalidation(t *testing.T) {
	store := newTestStore(t)
	now := time.Now().Truncate(time.Second)
	const nodeID = "node-multi-disk"
	if _, _, err := store.updateNodeStats(testMultiDiskStats(nodeID, now)); err != nil {
		t.Fatalf("updateNodeStats: %v", err)
	}

	// Warm WS snapshot cache before any hiding.
	r0 := store.scTickInspect(now, now, true, true, 0, 0, false, false)
	pubHash0, admHash0 := r0.publicHash, r0.adminHash
	r0.publicBuf.release()
	r0.adminBuf.release()

	// 1. Hide 1 of 3 disks (with trailing slash to verify Unix path canonicalization).
	hide1 := []string{"/mnt/secret-nas/"}
	if _, ok, err := store.UpdateProfile(nodeID, NodeProfileUpdate{HiddenDisks: &hide1}); err != nil || !ok {
		t.Fatalf("UpdateProfile hide 1: ok=%v err=%v", ok, err)
	}
	r1 := store.scTickInspect(now, now, true, true, admHash0, pubHash0, true, true)
	if r1.publicBuf == nil || r1.adminBuf == nil || r1.publicHash == pubHash0 || r1.adminHash == admHash0 {
		t.Fatalf("expected WS cache invalidation on HiddenDisks update, pubBuf=%v admBuf=%v pubHash=%d->%d admHash=%d->%d",
			r1.publicBuf != nil, r1.adminBuf != nil, pubHash0, r1.publicHash, admHash0, r1.adminHash)
	}
	pubHash1, admHash1 := r1.publicHash, r1.adminHash
	r1.publicBuf.release()
	r1.adminBuf.release()

	assertPublicShallowDeepJSONParity(t, "hide-1-of-3", store.AdminSnapshot()[0])
	pv1 := store.Snapshot()[0]
	if len(pv1.Stats.DiskDetails) != 2 {
		t.Fatalf("hide 1/3: expected 2 DiskDetails, got %d: %+v", len(pv1.Stats.DiskDetails), pv1.Stats.DiskDetails)
	}
	if pv1.Stats.DiskDetails[0].Name != "nvme0n1" || pv1.Stats.DiskDetails[1].Name != "Disk 2" || pv1.Stats.DiskDetails[1].Type != "HDD" {
		t.Fatalf("hide 1/3: unexpected visible DiskDetails: %+v", pv1.Stats.DiskDetails)
	}
	if len(pv1.Stats.Disk) != 1 || pv1.Stats.Disk[0].Total != 3000e9 || pv1.Stats.Disk[0].Used != 800e9 || pv1.Stats.Disk[0].Free != 2200e9 {
		t.Fatalf("hide 1/3: unexpected aggregate Disk: %+v", pv1.Stats.Disk)
	}
	if pv1.Stats.DiskIO != (metrics.DiskIO{ReadBytes: 4000, WriteBytes: 6000, ReadBytesPerSec: 400, WriteBytesPerSec: 600}) {
		t.Fatalf("hide 1/3: unexpected DiskIO: %+v", pv1.Stats.DiskIO)
	}
	if pv1.Stats.DiskType != "NVMe" {
		t.Fatalf("hide 1/3: expected DiskType=NVMe, got %q", pv1.Stats.DiskType)
	}

	// 2. Hide 2 of 3 disks (with lowercase Windows drive "z:" matching "Z:").
	hide2 := []string{"nvme0n1", "z:"}
	if _, ok, err := store.UpdateProfile(nodeID, NodeProfileUpdate{HiddenDisks: &hide2}); err != nil || !ok {
		t.Fatalf("UpdateProfile hide 2: ok=%v err=%v", ok, err)
	}
	assertPublicShallowDeepJSONParity(t, "hide-2-of-3", store.AdminSnapshot()[0])
	pv2 := store.Snapshot()[0]
	if len(pv2.Stats.DiskDetails) != 1 {
		t.Fatalf("hide 2/3: expected 1 DiskDetails, got %d: %+v", len(pv2.Stats.DiskDetails), pv2.Stats.DiskDetails)
	}
	if pv2.Stats.DiskDetails[0].Name != "" || pv2.Stats.DiskDetails[0].Model != "Synology Vault" || pv2.Stats.DiskDetails[0].Type != "Network" {
		t.Fatalf("hide 2/3: unexpected remaining DiskDetails: %+v", pv2.Stats.DiskDetails[0])
	}
	if len(pv2.Stats.Disk) != 1 || pv2.Stats.Disk[0].Total != 4000e9 || pv2.Stats.Disk[0].Used != 2500e9 || pv2.Stats.Disk[0].Free != 1500e9 || math.Abs(pv2.Stats.Disk[0].UsedPercent-62.5) > 1e-6 {
		t.Fatalf("hide 2/3: unexpected aggregate Disk: %+v", pv2.Stats.Disk)
	}
	if pv2.Stats.DiskIO != (metrics.DiskIO{ReadBytes: 5000, WriteBytes: 6000, ReadBytesPerSec: 500, WriteBytesPerSec: 600}) {
		t.Fatalf("hide 2/3: unexpected DiskIO: %+v", pv2.Stats.DiskIO)
	}
	if pv2.Stats.DiskType != "Network" {
		t.Fatalf("hide 2/3: expected recomputed DiskType=Network, got %q", pv2.Stats.DiskType)
	}

	// 2b. Hide 2 of 3 leaving only Cloud disk -> Cloud mapped to HDD and empty model redacted to "Disk 1".
	hide2Cloud := []string{"nvme0n1", "/mnt/secret-nas"}
	if _, ok, err := store.UpdateProfile(nodeID, NodeProfileUpdate{HiddenDisks: &hide2Cloud}); err != nil || !ok {
		t.Fatalf("UpdateProfile hide2Cloud: ok=%v err=%v", ok, err)
	}
	pv2c := store.Snapshot()[0]
	if len(pv2c.Stats.DiskDetails) != 1 || pv2c.Stats.DiskDetails[0].Name != "Disk 1" || pv2c.Stats.DiskType != "HDD" {
		t.Fatalf("hide 2/3 cloud-only: unexpected view: details=%+v diskType=%q", pv2c.Stats.DiskDetails, pv2c.Stats.DiskType)
	}

	// 3. Hide all 3 disks -> Case A wipes DiskDetails, Disk, DiskIO, and Stats.DiskType (when profile DiskType == "").
	hideAll3 := []string{"nvme0n1", "/mnt/secret-nas", "Z:"}
	if _, ok, err := store.UpdateProfile(nodeID, NodeProfileUpdate{HiddenDisks: &hideAll3}); err != nil || !ok {
		t.Fatalf("UpdateProfile hide all 3: ok=%v err=%v", ok, err)
	}
	rAll := store.scTickInspect(now, now, true, true, admHash1, pubHash1, true, true)
	if rAll.publicBuf == nil || rAll.adminBuf == nil || rAll.publicHash == pubHash1 || rAll.adminHash == admHash1 {
		t.Fatalf("expected WS cache invalidation on hide-all-3")
	}
	pubHashAll, admHashAll := rAll.publicHash, rAll.adminHash
	rAll.publicBuf.release()
	rAll.adminBuf.release()

	assertPublicShallowDeepJSONParity(t, "hide-all-3", store.AdminSnapshot()[0])
	pvAll := store.Snapshot()[0]
	if pvAll.Stats.DiskDetails != nil || pvAll.Stats.Disk != nil || pvAll.Stats.DiskIO != (metrics.DiskIO{}) || pvAll.Stats.DiskType != "" {
		t.Fatalf("hide all 3: expected all storage cleared, got details=%+v disk=%+v io=%+v diskType=%q",
			pvAll.Stats.DiskDetails, pvAll.Stats.Disk, pvAll.Stats.DiskIO, pvAll.Stats.DiskType)
	}

	// Admin profile DiskType override is preserved even when disks are hidden.
	overrideDT := "SSD"
	if _, ok, err := store.UpdateProfile(nodeID, NodeProfileUpdate{DiskType: &overrideDT}); err != nil || !ok {
		t.Fatalf("UpdateProfile DiskType override: ok=%v err=%v", ok, err)
	}
	pvOverride := store.Snapshot()[0]
	if pvOverride.DiskType != "SSD" || pvOverride.Stats.DiskType != "NVMe" {
		t.Fatalf("expected profile DiskType override preserved, got v.DiskType=%q stats.DiskType=%q", pvOverride.DiskType, pvOverride.Stats.DiskType)
	}

	// 4. Clearing HiddenDisks restores full visible storage and invalidates cache.
	empty := []string{}
	clearDT := ""
	if _, ok, err := store.UpdateProfile(nodeID, NodeProfileUpdate{HiddenDisks: &empty, DiskType: &clearDT}); err != nil || !ok {
		t.Fatalf("UpdateProfile clear HiddenDisks: ok=%v err=%v", ok, err)
	}
	rRestored := store.scTickInspect(now, now, true, true, admHashAll, pubHashAll, true, true)
	if rRestored.publicBuf == nil || rRestored.adminBuf == nil || rRestored.publicHash != pubHash0 || rRestored.adminHash != admHash0 {
		t.Fatalf("expected WS cache restored to initial hashes after clearing HiddenDisks")
	}
	rRestored.publicBuf.release()
	rRestored.adminBuf.release()

	pvRestored := store.Snapshot()[0]
	if len(pvRestored.Stats.DiskDetails) != 3 || len(pvRestored.Stats.Disk) != 1 || pvRestored.Stats.Disk[0].Total != 7000e9 {
		t.Fatalf("expected restored 3 disks after clearing HiddenDisks, got details=%d disk=%+v", len(pvRestored.Stats.DiskDetails), pvRestored.Stats.Disk)
	}
}

func TestPublicStorageCaseBFallbackAndWildcardEmptyDetails(t *testing.T) {
	store := newTestStore(t)
	now := time.Now().Truncate(time.Second)

	// Node A: DiskDetails has totals only (Used==0, Free==0 on both visible and hidden disks) -> Case B fallback uses origPartUsed.
	const nodeFallback = "node-fallback"
	if _, _, err := store.updateNodeStats(metrics.NodeStats{
		NodeID: nodeFallback, Timestamp: now.Unix(), DiskType: "SSD",
		DiskDetailsCollected: true, DiskDetailsUpdatedAt: now.Unix(),
		Disk: []metrics.DiskPartition{
			{Device: "/dev/sda1", Mountpoint: "/", Fstype: "ext4", Total: 500e9, Used: 180e9, Free: 320e9, UsedPercent: 36},
			{Device: "nas:/share", Mountpoint: "/mnt/nas", Fstype: "nfs4", Total: 2000e9, Used: 1500e9, Free: 500e9, UsedPercent: 75},
		},
		DiskDetails: []metrics.DiskDevice{
			{Name: "sda", Model: "Crucial MX500", Type: "SSD", System: true, Total: 500e9},
			{Name: "/mnt/nas", Model: "NAS", Type: "Network", Total: 2000e9},
		},
	}); err != nil {
		t.Fatalf("updateNodeStats fallback: %v", err)
	}
	hideNAS := []string{"/mnt/nas"}
	if _, ok, err := store.UpdateProfile(nodeFallback, NodeProfileUpdate{HiddenDisks: &hideNAS}); err != nil || !ok {
		t.Fatalf("UpdateProfile fallback: ok=%v err=%v", ok, err)
	}
	var pvFallback NodeView
	for _, n := range store.Snapshot() {
		if n.Stats.NodeID == nodeFallback {
			pvFallback = n
		}
	}
	if len(pvFallback.Stats.Disk) != 1 || pvFallback.Stats.Disk[0].Total != 500e9 || pvFallback.Stats.Disk[0].Used != 180e9 || pvFallback.Stats.Disk[0].Free != 320e9 {
		t.Fatalf("Case B fallback aggregate mismatch: %+v", pvFallback.Stats.Disk)
	}

	// Node B: DiskDetails is empty; test Case C partition filtering and wildcard "*".
	const nodeNoDetails = "node-no-details"
	if _, _, err := store.updateNodeStats(metrics.NodeStats{
		NodeID: nodeNoDetails, Timestamp: now.Unix(), DiskType: "SSD",
		Disk: []metrics.DiskPartition{
			{Device: "/dev/vda1", Mountpoint: "/", Fstype: "ext4", Total: 400e9, Used: 100e9, Free: 300e9, UsedPercent: 25},
			{Device: "/dev/vdb1", Mountpoint: "/mnt/private", Fstype: "xfs", Total: 600e9, Used: 400e9, Free: 200e9, UsedPercent: 66.67},
		},
		DiskIO: metrics.DiskIO{ReadBytes: 1234, WriteBytes: 5678, ReadBytesPerSec: 12, WriteBytesPerSec: 34},
	}); err != nil {
		t.Fatalf("updateNodeStats no-details: %v", err)
	}

	findPub := func(id string) NodeView {
		for _, n := range store.Snapshot() {
			if n.Stats.NodeID == id {
				return n
			}
		}
		t.Fatalf("node %s not found in Snapshot", id)
		return NodeView{}
	}

	// Case C with 1 partition hidden.
	hidePriv := []string{"/mnt/private/"}
	if _, ok, err := store.UpdateProfile(nodeNoDetails, NodeProfileUpdate{HiddenDisks: &hidePriv}); err != nil || !ok {
		t.Fatalf("UpdateProfile hidePriv: ok=%v err=%v", ok, err)
	}
	pvPart := findPub(nodeNoDetails)
	if len(pvPart.Stats.Disk) != 1 || pvPart.Stats.Disk[0].Total != 400e9 || pvPart.Stats.Disk[0].Used != 100e9 || pvPart.Stats.Disk[0].Free != 300e9 ||
		pvPart.Stats.Disk[0].Device != "" || pvPart.Stats.Disk[0].Mountpoint != "" || pvPart.Stats.Disk[0].Fstype != "" {
		t.Fatalf("Case C partial filter mismatch: %+v", pvPart.Stats.Disk)
	}

	// Case C with all partitions hidden -> Disk nil, DiskIO zeroed, Stats.DiskType cleared.
	hideAllParts := []string{"/dev/vda1", "/mnt/private"}
	if _, ok, err := store.UpdateProfile(nodeNoDetails, NodeProfileUpdate{HiddenDisks: &hideAllParts}); err != nil || !ok {
		t.Fatalf("UpdateProfile hideAllParts: ok=%v err=%v", ok, err)
	}
	pvZero := findPub(nodeNoDetails)
	if pvZero.Stats.Disk != nil || pvZero.Stats.DiskIO != (metrics.DiskIO{}) || pvZero.Stats.DiskType != "" {
		t.Fatalf("Case C all-hidden mismatch: disk=%+v io=%+v type=%q", pvZero.Stats.Disk, pvZero.Stats.DiskIO, pvZero.Stats.DiskType)
	}

	// Wildcard "*" when DiskDetails is empty -> Case A clears everything.
	hideStar := []string{"*"}
	if _, ok, err := store.UpdateProfile(nodeNoDetails, NodeProfileUpdate{HiddenDisks: &hideStar}); err != nil || !ok {
		t.Fatalf("UpdateProfile wildcard: ok=%v err=%v", ok, err)
	}
	for _, av := range store.AdminSnapshot() {
		if av.Stats.NodeID == nodeNoDetails {
			assertPublicShallowDeepJSONParity(t, "wildcard-empty-details", av)
		}
	}
	pvStar := findPub(nodeNoDetails)
	if pvStar.Stats.DiskDetails != nil || pvStar.Stats.Disk != nil || pvStar.Stats.DiskIO != (metrics.DiskIO{}) || pvStar.Stats.DiskType != "" {
		t.Fatalf("wildcard '*' mismatch: details=%+v disk=%+v io=%+v type=%q",
			pvStar.Stats.DiskDetails, pvStar.Stats.Disk, pvStar.Stats.DiskIO, pvStar.Stats.DiskType)
	}
}

func TestHiddenDisksNormalizationExportImportSQLiteAndInvariants(t *testing.T) {
	// 1. normalizeHiddenDisks: clean, drop empty, dedup, sort, cap at 128.
	raw := make([]string, 0, 140)
	raw = append(raw, "  ", "\t\n", "  Z: ", "nvme0n1", "nvme0n1", "<b>/mnt/nas</b>")
	for i := 0; i < 135; i++ {
		raw = append(raw, fmt.Sprintf("disk-%03d", i))
	}
	norm := normalizeHiddenDisks(raw)
	if len(norm) != maxHiddenDisks {
		t.Fatalf("expected cap at %d, got %d", maxHiddenDisks, len(norm))
	}
	if !slices.IsSorted(norm) {
		t.Fatalf("normalizeHiddenDisks output not sorted: %v", norm[:10])
	}
	if !slices.Contains(norm, "b/mnt/nas/b") {
		t.Fatalf("expected cleanAgentText sanitization on HTML tags, got %v", norm[:10])
	}
	if !slices.Equal(normalizeHiddenDisks(norm), norm) {
		t.Fatalf("normalizeHiddenDisks is not idempotent")
	}

	// 2. isPublicDiskHidden matching edge cases (Windows drive letter, drive root, Unix path, UNC).
	if !isPublicDiskHidden("Z:", []string{"z:"}) || !isPublicDiskHidden(`Z:\`, []string{"z:"}) || !isPublicDiskHidden("z:/", []string{"Z:"}) {
		t.Fatalf("Windows drive case-insensitive match failed")
	}
	if !isPublicDiskHidden("/mnt/secret-nas/", []string{"/mnt/secret-nas"}) || !isPublicDiskHidden("/mnt//secret-nas/.", []string{"/mnt/secret-nas"}) {
		t.Fatalf("Unix path canonicalization match failed")
	}
	if !isPublicDiskHidden("", []string{"*"}) || !isPublicDiskHidden("anything", []string{"*"}) {
		t.Fatalf("wildcard '*' match failed")
	}
	if isPublicDiskHidden("nvme0n1", []string{"nvme1n1", "Z:"}) {
		t.Fatalf("unexpected match for unrelated disk")
	}

	// 3. SQLite persistence round-trip + ExportConfig -> ImportConfig round-trip + VerifyInvariants.
	dir := t.TempDir()
	dbPath := filepath.Join(dir, stateDBFileName)
	store := openTestSQLiteFaultStore(t, dbPath, "boot-token")
	now := time.Now().Truncate(time.Second)
	const nodeID = "node-persist-hd"
	if _, _, err := store.updateNodeStats(testMultiDiskStats(nodeID, now)); err != nil {
		t.Fatalf("updateNodeStats: %v", err)
	}
	dirtyHidden := []string{" Z: ", "/mnt/secret-nas", "Z:", "", "nvme0n1"}
	prof, ok, err := store.UpdateProfile(nodeID, NodeProfileUpdate{HiddenDisks: &dirtyHidden})
	if err != nil || !ok {
		t.Fatalf("UpdateProfile: ok=%v err=%v", ok, err)
	}
	wantHidden := []string{"/mnt/secret-nas", "Z:", "nvme0n1"}
	if !slices.Equal(prof.HiddenDisks, wantHidden) {
		t.Fatalf("UpdateProfile normalized HiddenDisks=%v want %v", prof.HiddenDisks, wantHidden)
	}
	if err := store.VerifyInvariants(); err != nil {
		t.Fatalf("VerifyInvariants after UpdateProfile: %v", err)
	}

	// ExportConfig -> ImportConfig round-trip into a fresh SQLite-backed store.
	exported := store.ExportConfig()
	if exported.Profiles[nodeID] == nil || !slices.Equal(exported.Profiles[nodeID].HiddenDisks, wantHidden) {
		t.Fatalf("ExportConfig missing HiddenDisks: %+v", exported.Profiles[nodeID])
	}
	// Inject unsorted/duplicate HiddenDisks into transfer payload to ensure ImportConfig normalizes it.
	exported.Profiles[nodeID].HiddenDisks = []string{"Z:", " ", "/mnt/secret-nas", "Z:", "nvme0n1"}

	importStore := openTestSQLiteFaultStore(t, filepath.Join(dir, "imported.db"), "boot-token")
	t.Cleanup(func() { _ = importStore.Close() })
	if _, err := importStore.ImportConfig(exported); err != nil {
		t.Fatalf("ImportConfig: %v", err)
	}
	if err := importStore.VerifyInvariants(); err != nil {
		t.Fatalf("VerifyInvariants after ImportConfig: %v", err)
	}
	importStore.mu.RLock()
	gotImported := slices.Clone(importStore.profiles[nodeID].HiddenDisks)
	importStore.mu.RUnlock()
	if !slices.Equal(gotImported, wantHidden) {
		t.Fatalf("ImportConfig HiddenDisks=%v want %v", gotImported, wantHidden)
	}

	// SQLite close + reload round-trip.
	if err := store.Close(); err != nil {
		t.Fatalf("store.Close: %v", err)
	}
	reloaded := openTestSQLiteFaultStore(t, dbPath, "boot-token")
	t.Cleanup(func() { _ = reloaded.Close() })
	if err := reloaded.VerifyInvariants(); err != nil {
		t.Fatalf("VerifyInvariants after SQLite reload: %v", err)
	}
	reloaded.mu.RLock()
	gotReloaded := slices.Clone(reloaded.profiles[nodeID].HiddenDisks)
	reloaded.mu.RUnlock()
	if !slices.Equal(gotReloaded, wantHidden) {
		t.Fatalf("SQLite reload HiddenDisks=%v want %v", gotReloaded, wantHidden)
	}

	// 4. VerifyInvariants rejects invalid HiddenDisks and SanitizeLoadedState repairs them.
	for _, tc := range []struct {
		name string
		bad  []string
	}{
		{"unsorted", []string{"nvme0n1", "/mnt/nas"}},
		{"duplicate", []string{"sda", "sda"}},
		{"empty_elem", []string{""}},
		{"untrimmed", []string{" sda "}},
		{"over_cap", make([]string, maxHiddenDisks+1)},
	} {
		if tc.name == "over_cap" {
			for i := range tc.bad {
				tc.bad[i] = fmt.Sprintf("d-%03d", i)
			}
		}
		reloaded.mu.Lock()
		reloaded.profiles[nodeID].HiddenDisks = slices.Clone(tc.bad)
		reloaded.mu.Unlock()
		if err := reloaded.VerifyInvariants(); err == nil {
			t.Fatalf("VerifyInvariants(%s): expected error for invalid HiddenDisks=%v, got nil", tc.name, tc.bad)
		}
		reloaded.SanitizeLoadedState()
		if err := reloaded.VerifyInvariants(); err != nil {
			t.Fatalf("VerifyInvariants(%s) after SanitizeLoadedState: %v", tc.name, err)
		}
	}
}

func TestPublicStorageRemoteModelRedactionAndCaseCDiskIOGuard(t *testing.T) {
	store := newTestStore(t)
	now := time.Now().Truncate(time.Second)
	const nodeID = "node-remote-models"

	if _, _, err := store.updateNodeStats(metrics.NodeStats{
		NodeID: nodeID, Timestamp: now.Unix(), DiskType: "NVMe",
		DiskDetailsCollected: true, DiskDetailsUpdatedAt: now.Unix(),
		Disk: []metrics.DiskPartition{
			{Device: "/dev/nvme0n1p1", Mountpoint: "/", Fstype: "ext4", Total: 1000e9, Used: 250e9, Free: 750e9, UsedPercent: 25},
		},
		DiskIO: metrics.DiskIO{ReadBytes: 4200, WriteBytes: 8400, ReadBytesPerSec: 120, WriteBytesPerSec: 240},
		DiskDetails: []metrics.DiskDevice{
			// Clean physical & cloud labels that must be preserved.
			{Name: "nvme0n1", Model: "Samsung 990 PRO", Type: "NVMe", System: true, Total: 1000e9, Used: 250e9, Free: 750e9},
			{Name: "/mnt/vault", Model: "Synology Vault", Type: "Network", Total: 2000e9},
			{Name: "O:", Model: "OpenList · NTFS", Type: "Cloud", Total: 1000e9},
			// Real metrics-style remote mount models that must be redacted (and Name becomes "Disk N").
			{Name: "/mnt/media", Model: "10.0.0.10:/volume1/media", Type: "Network", Total: 4000e9},
			{Name: "/mnt/rclone", Model: "rclone-s3:prod-backups", Type: "Cloud", Total: 8000e9},
			{Name: "Z:", Model: `\\10.0.0.10\private · Vault · NTFS`, Type: "Network", Total: 3000e9},
			{Name: "/mnt/dav", Model: "https://dav.internal/secret", Type: "FUSE", Total: 500e9},
			{Name: "N:", Model: "//nas.corp/share", Type: "Network", Total: 1500e9},
			// Non-remote Name with absolute path / URL in Model still redacts Model while keeping safe Name.
			{Name: "dm-0", Model: "/dev/mapper/cryptroot", Type: "SSD", Total: 200e9},
		},
	}); err != nil {
		t.Fatalf("updateNodeStats: %v", err)
	}

	adminView := store.AdminSnapshot()[0]
	assertPublicShallowDeepJSONParity(t, "remote-models", adminView)

	// Verify WS cache (shallow=true) AND Store.Snapshot() (shallow=false) both redact all remote models without mutating admin.
	res := store.scTickInspect(now, now, true, true, 0, 0, false, false)
	defer res.publicBuf.release()
	defer res.adminBuf.release()

	var pubCacheBytes, admCacheBytes bytes.Buffer
	if err := res.publicBuf.writeTo(&pubCacheBytes); err != nil {
		t.Fatalf("publicBuf.writeTo: %v", err)
	}
	if err := res.adminBuf.writeTo(&admCacheBytes); err != nil {
		t.Fatalf("adminBuf.writeTo: %v", err)
	}
	pubStr := pubCacheBytes.String()
	for _, secret := range []string{
		"10.0.0.10:/volume1/media",
		"10.0.0.10",
		"rclone-s3:prod-backups",
		"prod-backups",
		`\\10.0.0.10\private`,
		"https://dav.internal/secret",
		"dav.internal",
		"//nas.corp/share",
		"nas.corp",
		"/dev/mapper/cryptroot",
		"/mnt/media",
		"/mnt/rclone",
		"/mnt/dav",
		"/mnt/vault",
	} {
		if strings.Contains(pubStr, secret) {
			t.Fatalf("public WS cache leaked remote model/path %q: %s", secret, pubStr)
		}
	}

	// Admin cache must preserve every raw remote model intact.
	var admSnap Snapshot
	if err := json.Unmarshal(admCacheBytes.Bytes(), &admSnap); err != nil {
		t.Fatalf("unmarshal admin cache: %v", err)
	}
	if len(admSnap.Nodes) != 1 || admSnap.Nodes[0].Stats.DiskDetails[3].Model != "10.0.0.10:/volume1/media" ||
		admSnap.Nodes[0].Stats.DiskDetails[5].Model != `\\10.0.0.10\private · Vault · NTFS` {
		t.Fatalf("admin cache remote models corrupted: %+v", admSnap.Nodes[0].Stats.DiskDetails)
	}

	// Verify exact sanitized fields on Store.Snapshot().
	pubView := store.Snapshot()[0]
	dd := pubView.Stats.DiskDetails
	if len(dd) != 9 {
		t.Fatalf("expected 9 DiskDetails, got %d", len(dd))
	}
	if dd[0].Name != "nvme0n1" || dd[0].Model != "Samsung 990 PRO" {
		t.Fatalf("dd[0] altered: %+v", dd[0])
	}
	if dd[1].Name != "" || dd[1].Model != "Synology Vault" {
		t.Fatalf("dd[1] clean label should be kept with empty Name: %+v", dd[1])
	}
	if dd[2].Name != "" || dd[2].Model != "OpenList · NTFS" || dd[2].Type != "HDD" {
		t.Fatalf("dd[2] OpenList label should be kept & Cloud->HDD: %+v", dd[2])
	}
	for idx, wantName := range map[int]string{3: "Disk 4", 4: "Disk 5", 5: "Disk 6", 6: "Disk 7", 7: "Disk 8"} {
		if dd[idx].Model != "" || dd[idx].Name != wantName {
			t.Fatalf("dd[%d] expected Model=\"\" Name=%q, got Model=%q Name=%q", idx, wantName, dd[idx].Model, dd[idx].Name)
		}
	}
	if dd[4].Type != "HDD" {
		t.Fatalf("dd[4] rclone Cloud should map to HDD, got %q", dd[4].Type)
	}
	if dd[8].Name != "dm-0" || dd[8].Model != "" {
		t.Fatalf("dd[8] expected safe Name=dm-0 and redacted Model=\"\", got %+v", dd[8])
	}

	// Case C guard: hiding a stale partition entry ("/") when visible DiskDetails remain must NOT zero DiskIO/DiskType.
	stalePartHide := []string{"/"}
	if _, ok, err := store.UpdateProfile(nodeID, NodeProfileUpdate{HiddenDisks: &stalePartHide}); err != nil || !ok {
		t.Fatalf("UpdateProfile stalePartHide: ok=%v err=%v", ok, err)
	}
	pvStale := store.Snapshot()[0]
	if pvStale.Stats.DiskIO != (metrics.DiskIO{ReadBytes: 4200, WriteBytes: 8400, ReadBytesPerSec: 120, WriteBytesPerSec: 240}) {
		t.Fatalf("Case C over-zeroed DiskIO while DiskDetails remain: %+v", pvStale.Stats.DiskIO)
	}
	if pvStale.Stats.DiskType != "NVMe" {
		t.Fatalf("Case C cleared DiskType while DiskDetails remain: %q", pvStale.Stats.DiskType)
	}
}
