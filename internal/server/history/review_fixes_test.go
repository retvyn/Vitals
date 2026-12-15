package history

import (
	"context"
	"testing"
	"time"

	"vitals/internal/metrics"
)

func TestResourceStoreDeleteAndImmediateReObservePreservesPostDeleteSample(t *testing.T) {
	store, err := OpenResourceStore(t.TempDir(), 7)
	if err != nil {
		t.Fatalf("OpenResourceStore: %v", err)
	}
	defer func() { _ = store.Close() }()

	base := time.Now().UTC().Truncate(time.Minute).Add(-5 * time.Minute)
	nodeID := "node-reobs"
	if err := store.Observe(nodeID, metrics.NodeStats{
		CPU:    metrics.CPUInfo{UsagePercent: 20},
		Memory: metrics.MemInfo{Total: 1000, Used: 200, UsedPercent: 20},
	}, base); err != nil {
		t.Fatalf("first Observe: %v", err)
	}
	if err := store.FlushExpired(base.Add(time.Minute)); err != nil {
		t.Fatalf("first FlushExpired: %v", err)
	}

	if err := store.DeleteNode(nodeID); err != nil {
		t.Fatalf("DeleteNode: %v", err)
	}

	// Re-observe within the exact same 30s bucket immediately after DeleteNode.
	if err := store.Observe(nodeID, metrics.NodeStats{
		CPU:    metrics.CPUInfo{UsagePercent: 85},
		Memory: metrics.MemInfo{Total: 1000, Used: 850, UsedPercent: 85},
	}, base.Add(5*time.Second)); err != nil {
		t.Fatalf("post-delete Observe: %v", err)
	}
	if err := store.FlushExpired(base.Add(2 * time.Minute)); err != nil {
		t.Fatalf("post-delete FlushExpired: %v", err)
	}

	res, err := store.QueryPublicRange(context.Background(), nodeID, base.Add(-time.Minute), base.Add(3*time.Minute))
	if err != nil {
		t.Fatalf("QueryPublicRange: %v", err)
	}
	if res == nil || len(res.CPU) != 1 || res.CPU[0] == nil || *res.CPU[0] < 80 {
		t.Fatalf("expected post-delete sample ~85%% preserved after DeleteNode, got %+v", res)
	}
}
