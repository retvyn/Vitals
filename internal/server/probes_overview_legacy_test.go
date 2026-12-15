package server

import (
	"cmp"
	"context"
	"log"
	"math"
	"slices"
	"strings"
	"time"

	"vitals/internal/server/history"
)

// Test-only legacy probe overview oracle helpers kept out of production binaries.

func (s *Store) QueryNodeProbeOverviewStats(ctx context.Context, id string, from, to time.Time) (map[string]*history.NetworkOverviewStats, error) {
	if id = strings.TrimSpace(id); id == "" || s == nil || s.historyManager == nil || s.historyManager.NetworkStore() == nil {
		return map[string]*history.NetworkOverviewStats{}, nil
	}
	return s.historyManager.NetworkStore().QueryOverviewStats(ctx, id, from, to)
}

func (h *sfLatencyHistogram) addWeighted(values []float64, totalCount int) {
	n := len(values)
	if n == 0 {
		return
	}
	if totalCount < n {
		totalCount = n
	}
	minVal, maxVal := math.Inf(1), math.Inf(-1)
	minBin, maxBin := uint16(latHistLogBins), uint16(0)
	var added uint64

	if totalCount == n && h.bins64 == nil && h.total+uint64(n) <= math.MaxUint16 {
		for _, v := range values {
			if idx := (math.Float64bits(v) >> latHistShift) - latHistBaseKey; idx < latHistLogBins {
				h.bins16[idx]++
				b := uint16(idx)
				if b < minBin {
					minBin = b
				}
				if b > maxBin {
					maxBin = b
				}
				if v < minVal {
					minVal = v
				}
				if v > maxVal {
					maxVal = v
				}
				added++
			} else if h.addEdge(v, 1, &minVal, &maxVal) {
				added++
			}
		}
	} else {
		un := uint64(n)
		tc := uint64(totalCount)
		base := tc / un
		rem := tc % un
		var errAcc uint64
		for _, v := range values {
			w := base
			errAcc += rem
			if errAcc >= un {
				errAcc -= un
				w++
			}
			if idx := (math.Float64bits(v) >> latHistShift) - latHistBaseKey; idx < latHistLogBins {
				b := uint16(idx)
				if b < minBin {
					minBin = b
				}
				if b > maxBin {
					maxBin = b
				}
				if v < minVal {
					minVal = v
				}
				if v > maxVal {
					maxVal = v
				}
				if h.bins64 == nil {
					if cur := uint64(h.bins16[idx]); cur+w <= math.MaxUint16 {
						h.bins16[idx] = uint16(cur + w)
					} else {
						pMin, pMax := minBin, maxBin
						if h.hasBin {
							if h.minBin < pMin {
								pMin = h.minBin
							}
							if h.maxBin > pMax {
								pMax = h.maxBin
							}
						}
						h.promote(pMin, pMax)
						h.bins64[idx] += w
					}
				} else {
					h.bins64[idx] += w
				}
				added += w
			} else if h.addEdge(v, w, &minVal, &maxVal) {
				added += w
			}
		}
	}

	h.applyBatchBounds(minBin, maxBin, minVal, maxVal, added)
}

func sfAddWeightedPair(h1, h2 *sfLatencyHistogram, values []float64, totalCount int) {
	n := len(values)
	if n == 0 {
		return
	}
	if totalCount < n {
		totalCount = n
	}
	if totalCount == n && h1.bins64 == nil && h2.bins64 == nil &&
		h1.total+uint64(n) <= math.MaxUint16 && h2.total+uint64(n) <= math.MaxUint16 {
		minVal, maxVal := math.Inf(1), math.Inf(-1)
		minBin, maxBin := uint16(latHistLogBins), uint16(0)
		var added uint64
		b1, b2 := &h1.bins16, &h2.bins16
		for _, v := range values {
			if idx := (math.Float64bits(v) >> latHistShift) - latHistBaseKey; idx < latHistLogBins {
				b1[idx]++
				b2[idx]++
				b := uint16(idx)
				if b < minBin {
					minBin = b
				}
				if b > maxBin {
					maxBin = b
				}
				if v < minVal {
					minVal = v
				}
				if v > maxVal {
					maxVal = v
				}
				added++
			} else if h1.addEdge(v, 1, &minVal, &maxVal) {
				h2.addEdge(v, 1, &minVal, &maxVal)
				added++
			}
		}
		h1.applyBatchBounds(minBin, maxBin, minVal, maxVal, added)
		h2.applyBatchBounds(minBin, maxBin, minVal, maxVal, added)
		return
	}
	h1.addWeighted(values, totalCount)
	h2.addWeighted(values, totalCount)
}

func sfExtractStatsScalars(st *history.NetworkOverviewStats) (total, ok, latCount int, latSum float64, lossCount int, lossSum float64) {
	if st == nil {
		return
	}
	latCount, latSum = st.LatencyCount, st.LatencySum
	if latCount == 0 && len(st.Latencies) > 0 {
		latCount = len(st.Latencies)
		for _, v := range st.Latencies {
			latSum += v
		}
	}
	if st.AvailSamples > 0 {
		total = st.AvailSamples
		ok = st.AvailOK
	} else {
		total = max(st.LossCount, latCount)
		ok = latCount
	}
	lossCount, lossSum = st.LossCount, st.LossSum
	return
}

func sfAggregateProbeOverview(nodeStats map[string]map[string]*history.NetworkOverviewStats, catalog []TestCatalogItem, withNodes bool) ([]ProbeTargetOverview, []ProbeNodeOverview) {
	type groupKey struct {
		Type, Host, Name string
		Port             int
	}
	type targetAcc struct {
		sfProbeStatsAcc
		name        string
		lastNodeIdx int32
		nodeCount   int32
	}
	var catalogNames map[sfProbeCatalogKey]string
	if len(catalog) > 0 {
		catalogNames = make(map[sfProbeCatalogKey]string, len(catalog))
		for _, item := range catalog {
			if k := sfCanonicalProbeKey(item.Type, item.Host, item.Port); k.Host != "" {
				catalogNames[k] = strings.TrimSpace(item.Name)
			}
		}
	}
	nodeIDs := make([]string, 0, len(nodeStats))
	for id := range nodeStats {
		nodeIDs = append(nodeIDs, id)
	}
	slices.Sort(nodeIDs)

	targetHint := len(catalog)
	for _, nodeID := range nodeIDs {
		if n := len(nodeStats[nodeID]); n > targetHint {
			targetHint = n
			break
		}
	}
	targetIdx := make(map[groupKey]int, targetHint)
	keyToTarget := make(map[string]int, targetHint)
	targetAccs := make([]targetAcc, 0, targetHint)
	targetKeys := make([]groupKey, 0, targetHint)
	nodeCap := 0
	if withNodes {
		nodeCap = len(nodeIDs)
	}
	nodes := make([]ProbeNodeOverview, 0, nodeCap)
	var nodeFloatSlab []float64
	if withNodes && len(nodeIDs) > 0 {
		nodeFloatSlab = make([]float64, 0, len(nodeIDs)*3)
	}
	seriesKeys := make([]string, 0, targetHint)
	var nodeAcc sfProbeStatsAcc
	for nodeIdx, nodeID := range nodeIDs {
		series := nodeStats[nodeID]
		seriesKeys = seriesKeys[:0]
		for k := range series {
			seriesKeys = append(seriesKeys, k)
		}
		slices.Sort(seriesKeys)
		nodeAcc.reset()
		seenTargetCount := 0
		nodeIdx32 := int32(nodeIdx)
		for _, key := range seriesKeys {
			entry := series[key]
			if key == "" || entry == nil {
				continue
			}
			ti, cached := keyToTarget[key]
			if !cached {
				parsed, err := history.ParseNetworkSeriesKey(key)
				if err != nil {
					log.Printf("probes overview 跳过非法序列键 %q: %v", key, err)
					continue
				}
				if entry.AvailSamples == 0 && entry.LossCount == 0 && entry.LatencyCount == 0 && len(entry.Latencies) == 0 {
					continue
				}
				c := sfCanonicalProbeKey(parsed.Type, parsed.Host, parsed.Port)
				gkName := ""
				if c.Host == "" {
					gkName = strings.ToLower(strings.TrimSpace(parsed.Name))
				}
				gk := groupKey{c.Type, c.Host, gkName, c.Port}
				var exists bool
				ti, exists = targetIdx[gk]
				if !exists {
					ti = len(targetAccs)
					targetAccs = append(targetAccs, targetAcc{name: parsed.Name, lastNodeIdx: -1})
					targetKeys = append(targetKeys, gk)
					targetIdx[gk] = ti
				} else if targetAccs[ti].name == "" && parsed.Name != "" {
					targetAccs[ti].name = parsed.Name
				}
				if targetAccs[ti].name != "" || parsed.Name == "" {
					keyToTarget[key] = ti
				}
			} else if entry.AvailSamples == 0 && entry.LossCount == 0 && entry.LatencyCount == 0 && len(entry.Latencies) == 0 {
				continue
			}
			total, ok, latCount, latSum, lossCount, lossSum := sfExtractStatsScalars(entry)
			if total == 0 {
				continue
			}
			acc := &targetAccs[ti]
			acc.addScalars(total, ok, latCount, latSum, lossCount, lossSum)
			if acc.lastNodeIdx != nodeIdx32 {
				acc.lastNodeIdx = nodeIdx32
				acc.nodeCount++
				if withNodes {
					seenTargetCount++
				}
			}
			if withNodes {
				nodeAcc.addScalars(total, ok, latCount, latSum, lossCount, lossSum)
				sfAddWeightedPair(&acc.latencies, &nodeAcc.latencies, entry.Latencies, latCount)
			} else {
				acc.latencies.addWeighted(entry.Latencies, latCount)
			}
		}
		if withNodes {
			nodes = append(nodes, ProbeNodeOverview{nodeID, seenTargetCount, nodeAcc.metricsInto(&nodeFloatSlab)})
		}
	}
	order := make([]int, len(targetAccs))
	for i := range order {
		order[i] = i
	}
	slices.SortFunc(order, func(i, j int) int {
		a, b := targetKeys[i], targetKeys[j]
		return cmp.Or(cmp.Compare(a.Type, b.Type), cmp.Compare(a.Host, b.Host), cmp.Compare(a.Port, b.Port), cmp.Compare(a.Name, b.Name))
	})
	out := make([]ProbeTargetOverview, len(order))
	var targetFloatSlab []float64
	if len(order) > 0 {
		targetFloatSlab = make([]float64, 0, len(order)*3)
	}
	for i, ti := range order {
		acc := &targetAccs[ti]
		k := targetKeys[ti]
		out[i] = ProbeTargetOverview{scDefaultedTrim(catalogNames[sfCanonicalProbeKey(k.Type, k.Host, k.Port)], acc.name), k.Type, k.Host, k.Port, int(acc.nodeCount), acc.metricsInto(&targetFloatSlab)}
	}
	return out, nodes
}
