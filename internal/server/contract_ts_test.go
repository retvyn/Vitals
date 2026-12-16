package server

import (
	"fmt"
	"math"
	"os"
	"reflect"
	"regexp"
	"slices"
	"strconv"
	"strings"
	"testing"
	"time"

	"vitals/internal/metrics"
	"vitals/internal/updater"
)

type tsFieldInfo struct {
	Name     string
	Optional bool
}

type tsInterfaceDef struct {
	Name    string
	Extends []string
	Fields  map[string]tsFieldInfo
}

type tsParsedFile struct {
	Interfaces map[string]tsInterfaceDef
	TypeExprs  map[string]string
}

// stripTSComments removes // and /* */ comments while preserving string literals
// so identifiers or quotes inside comments cannot affect parsing.
func stripTSComments(src string) string {
	var b strings.Builder
	b.Grow(len(src))
	inSingle, inDouble, inTemplate := false, false, false
	inLineComment, inBlockComment := false, false

	for i := 0; i < len(src); i++ {
		ch := src[i]
		next := byte(0)
		if i+1 < len(src) {
			next = src[i+1]
		}
		if inLineComment {
			if ch == '\n' {
				inLineComment = false
				b.WriteByte('\n')
			}
			continue
		}
		if inBlockComment {
			if ch == '*' && next == '/' {
				inBlockComment = false
				i++
			} else if ch == '\n' {
				b.WriteByte('\n')
			}
			continue
		}
		if inSingle {
			b.WriteByte(ch)
			if ch == '\\' && i+1 < len(src) {
				i++
				b.WriteByte(src[i])
			} else if ch == '\'' {
				inSingle = false
			}
			continue
		}
		if inDouble {
			b.WriteByte(ch)
			if ch == '\\' && i+1 < len(src) {
				i++
				b.WriteByte(src[i])
			} else if ch == '"' {
				inDouble = false
			}
			continue
		}
		if inTemplate {
			b.WriteByte(ch)
			if ch == '\\' && i+1 < len(src) {
				i++
				b.WriteByte(src[i])
			} else if ch == '`' {
				inTemplate = false
			}
			continue
		}
		if ch == '/' && next == '/' {
			inLineComment = true
			i++
			continue
		}
		if ch == '/' && next == '*' {
			inBlockComment = true
			i++
			continue
		}
		switch ch {
		case '\'':
			inSingle = true
		case '"':
			inDouble = true
		case '`':
			inTemplate = true
		}
		b.WriteByte(ch)
	}
	return b.String()
}

var (
	tsInterfaceDeclRe = regexp.MustCompile(`(?m)^[ \t]*(?:export[ \t]+)?interface[ \t]+([A-Za-z_][A-Za-z0-9_]*)(?:[ \t]+extends[ \t]+([^{]+))?[ \t]*\{`)
	tsTypeDeclRe      = regexp.MustCompile(`(?m)^[ \t]*(?:export[ \t]+)?type[ \t]+([A-Za-z_][A-Za-z0-9_]*)[ \t]*=`)
	tsFieldPropRe     = regexp.MustCompile(`^(?:readonly[ \t]+)?(?:"([^"]+)"|'([^']+)'|([A-Za-z_$][A-Za-z0-9_$]*))[ \t]*(\?)?[ \t]*:`)
)

func findMatchingBrace(src string, openIdx int) (int, error) {
	depth := 0
	inSingle, inDouble, inTemplate := false, false, false
	for i := openIdx; i < len(src); i++ {
		ch := src[i]
		if inSingle {
			if ch == '\\' && i+1 < len(src) {
				i++
			} else if ch == '\'' {
				inSingle = false
			}
			continue
		}
		if inDouble {
			if ch == '\\' && i+1 < len(src) {
				i++
			} else if ch == '"' {
				inDouble = false
			}
			continue
		}
		if inTemplate {
			if ch == '\\' && i+1 < len(src) {
				i++
			} else if ch == '`' {
				inTemplate = false
			}
			continue
		}
		switch ch {
		case '\'':
			inSingle = true
		case '"':
			inDouble = true
		case '`':
			inTemplate = true
		case '{':
			depth++
		case '}':
			depth--
			if depth == 0 {
				return i, nil
			}
		}
	}
	return -1, fmt.Errorf("unbalanced '{' starting at byte %d", openIdx)
}

func parseTSInterfaceFields(body string) map[string]tsFieldInfo {
	fields := make(map[string]tsFieldInfo)
	depthBrace, depthAngle, depthParen, depthBracket := 0, 0, 0, 0
	inSingle, inDouble, inTemplate := false, false, false

	var stmt strings.Builder
	flush := func() {
		line := strings.TrimSpace(stmt.String())
		stmt.Reset()
		if line == "" {
			return
		}
		m := tsFieldPropRe.FindStringSubmatch(line)
		if m == nil {
			return
		}
		name := m[1]
		if name == "" {
			name = m[2]
		}
		if name == "" {
			name = m[3]
		}
		fields[name] = tsFieldInfo{
			Name:     name,
			Optional: m[4] == "?",
		}
	}

	for i := 0; i < len(body); i++ {
		ch := body[i]
		if inSingle {
			stmt.WriteByte(ch)
			if ch == '\\' && i+1 < len(body) {
				i++
				stmt.WriteByte(body[i])
			} else if ch == '\'' {
				inSingle = false
			}
			continue
		}
		if inDouble {
			stmt.WriteByte(ch)
			if ch == '\\' && i+1 < len(body) {
				i++
				stmt.WriteByte(body[i])
			} else if ch == '"' {
				inDouble = false
			}
			continue
		}
		if inTemplate {
			stmt.WriteByte(ch)
			if ch == '\\' && i+1 < len(body) {
				i++
				stmt.WriteByte(body[i])
			} else if ch == '`' {
				inTemplate = false
			}
			continue
		}

		atTop := depthBrace == 0 && depthAngle == 0 && depthParen == 0 && depthBracket == 0
		if atTop && (ch == ';' || ch == '\n') {
			flush()
			continue
		}

		switch ch {
		case '\'':
			inSingle = true
		case '"':
			inDouble = true
		case '`':
			inTemplate = true
		case '{':
			depthBrace++
		case '}':
			if depthBrace > 0 {
				depthBrace--
			}
		case '<':
			depthAngle++
		case '>':
			if depthAngle > 0 {
				depthAngle--
			}
		case '(':
			depthParen++
		case ')':
			if depthParen > 0 {
				depthParen--
			}
		case '[':
			depthBracket++
		case ']':
			if depthBracket > 0 {
				depthBracket--
			}
		}
		stmt.WriteByte(ch)
	}
	flush()
	return fields
}

func parseTSTypesSource(raw string) (*tsParsedFile, error) {
	cleaned := stripTSComments(raw)
	parsed := &tsParsedFile{
		Interfaces: make(map[string]tsInterfaceDef),
		TypeExprs:  make(map[string]string),
	}

	for _, loc := range tsInterfaceDeclRe.FindAllStringSubmatchIndex(cleaned, -1) {
		name := cleaned[loc[2]:loc[3]]
		var extends []string
		if loc[4] >= 0 && loc[5] >= 0 {
			for part := range strings.SplitSeq(cleaned[loc[4]:loc[5]], ",") {
				base := strings.TrimSpace(part)
				if idx := strings.IndexByte(base, '<'); idx >= 0 {
					base = strings.TrimSpace(base[:idx])
				}
				if base != "" {
					extends = append(extends, base)
				}
			}
		}
		openIdx := loc[1] - 1
		closeIdx, err := findMatchingBrace(cleaned, openIdx)
		if err != nil {
			return nil, fmt.Errorf("interface %s: %w", name, err)
		}
		parsed.Interfaces[name] = tsInterfaceDef{
			Name:    name,
			Extends: extends,
			Fields:  parseTSInterfaceFields(cleaned[openIdx+1 : closeIdx]),
		}
	}

	for _, loc := range tsTypeDeclRe.FindAllStringSubmatchIndex(cleaned, -1) {
		name := cleaned[loc[2]:loc[3]]
		exprStart := loc[1]
		// Scan until top-level semicolon.
		depthBrace, depthAngle, depthParen, depthBracket := 0, 0, 0, 0
		inSingle, inDouble := false, false
		end := -1
		for i := exprStart; i < len(cleaned); i++ {
			ch := cleaned[i]
			if inSingle {
				if ch == '\\' && i+1 < len(cleaned) {
					i++
				} else if ch == '\'' {
					inSingle = false
				}
				continue
			}
			if inDouble {
				if ch == '\\' && i+1 < len(cleaned) {
					i++
				} else if ch == '"' {
					inDouble = false
				}
				continue
			}
			switch ch {
			case '\'':
				inSingle = true
			case '"':
				inDouble = true
			case '{':
				depthBrace++
			case '}':
				if depthBrace > 0 {
					depthBrace--
				}
			case '<':
				depthAngle++
			case '>':
				if depthAngle > 0 {
					depthAngle--
				}
			case '(':
				depthParen++
			case ')':
				if depthParen > 0 {
					depthParen--
				}
			case '[':
				depthBracket++
			case ']':
				if depthBracket > 0 {
					depthBracket--
				}
			case ';':
				if depthBrace == 0 && depthAngle == 0 && depthParen == 0 && depthBracket == 0 {
					end = i
				}
			}
			if end >= 0 {
				break
			}
		}
		if end < 0 {
			return nil, fmt.Errorf("type %s: missing terminating ';'", name)
		}
		parsed.TypeExprs[name] = strings.TrimSpace(cleaned[exprStart:end])
	}

	return parsed, nil
}

func (p *tsParsedFile) resolveInterfaceFields(name string, visited map[string]bool) (map[string]tsFieldInfo, error) {
	if visited[name] {
		return nil, fmt.Errorf("cyclic extends involving interface %s", name)
	}
	def, ok := p.Interfaces[name]
	if !ok {
		return nil, fmt.Errorf("TS interface %q not found", name)
	}
	visited[name] = true
	defer delete(visited, name)

	out := make(map[string]tsFieldInfo, len(def.Fields))
	for _, base := range def.Extends {
		baseFields, err := p.resolveInterfaceFields(base, visited)
		if err != nil {
			return nil, fmt.Errorf("interface %s extends %s: %w", name, base, err)
		}
		for k, v := range baseFields {
			out[k] = v
		}
	}
	for k, v := range def.Fields {
		out[k] = v
	}
	return out, nil
}

func (p *tsParsedFile) resolveStringUnion(name string, visited map[string]bool) ([]string, error) {
	if visited[name] {
		return nil, fmt.Errorf("cyclic type alias involving %s", name)
	}
	expr, ok := p.TypeExprs[name]
	if !ok {
		return nil, fmt.Errorf("TS type alias %q not found", name)
	}
	visited[name] = true
	defer delete(visited, name)

	var values []string
	seen := make(map[string]struct{})
	add := func(v string) {
		if _, dup := seen[v]; !dup {
			seen[v] = struct{}{}
			values = append(values, v)
		}
	}

	for rawPart := range strings.SplitSeq(expr, "|") {
		part := strings.TrimSpace(rawPart)
		if part == "" {
			continue
		}
		if (strings.HasPrefix(part, `"`) && strings.HasSuffix(part, `"`)) ||
			(strings.HasPrefix(part, `'`) && strings.HasSuffix(part, `'`)) {
			if len(part) >= 2 {
				add(part[1 : len(part)-1])
				continue
			}
		}
		if _, isAlias := p.TypeExprs[part]; isAlias {
			sub, err := p.resolveStringUnion(part, visited)
			if err != nil {
				return nil, fmt.Errorf("type %s referencing %s: %w", name, part, err)
			}
			for _, v := range sub {
				add(v)
			}
			continue
		}
		return nil, fmt.Errorf("type %s contains unsupported union token %q", name, part)
	}
	slices.Sort(values)
	return values, nil
}

type goJSONFieldInfo struct {
	Name      string
	OmitEmpty bool
}

func extractGoJSONFields(t reflect.Type) map[string]goJSONFieldInfo {
	for t.Kind() == reflect.Pointer {
		t = t.Elem()
	}
	if t.Kind() != reflect.Struct {
		panic(fmt.Sprintf("extractGoJSONFields requires struct type, got %s", t.Kind()))
	}

	out := make(map[string]goJSONFieldInfo)
	var walk func(st reflect.Type)
	walk = func(st reflect.Type) {
		for i := 0; i < st.NumField(); i++ {
			f := st.Field(i)
			tag := f.Tag.Get("json")
			if tag == "-" {
				continue
			}
			tagName, opts, hasComma := strings.Cut(tag, ",")
			if f.Anonymous && tagName == "" {
				ft := f.Type
				for ft.Kind() == reflect.Pointer {
					ft = ft.Elem()
				}
				if ft.Kind() == reflect.Struct {
					walk(ft)
					continue
				}
			}
			if !f.IsExported() {
				continue
			}
			name := tagName
			if name == "" {
				name = f.Name
			}
			omitEmpty := false
			if hasComma {
				for opt := range strings.SplitSeq(opts, ",") {
					if opt == "omitempty" || opt == "omitzero" {
						omitEmpty = true
						break
					}
				}
			}
			// Outer struct fields take precedence over embedded fields in encoding/json.
			if _, exists := out[name]; !exists {
				out[name] = goJSONFieldInfo{
					Name:      name,
					OmitEmpty: omitEmpty,
				}
			}
		}
	}
	walk(t)
	return out
}

type tsContractTarget struct {
	name           string
	typesPaths     []string
	alertRulesPath string
	validationPath string
}

func contractTargets() []tsContractTarget {
	return []tsContractTarget{
		{
			name:           "vitals-web",
			typesPaths:     []string{"web/src/lib/types-telemetry.ts", "web/src/lib/types-admin.ts"},
			alertRulesPath: "web/src/lib/alert-rules.ts",
			validationPath: "web/src/lib/validation.ts",
		},
	}
}

func loadParsedTSFiles(t *testing.T, paths []string) *tsParsedFile {
	t.Helper()
	var combined strings.Builder
	for _, p := range paths {
		raw, err := os.ReadFile(p)
		if err != nil {
			t.Fatalf("read %s failed: %v", p, err)
		}
		combined.Write(raw)
		combined.WriteByte('\n')
	}
	parsed, err := parseTSTypesSource(combined.String())
	if err != nil {
		t.Fatalf("parse %v failed: %v", paths, err)
	}
	return parsed
}

func TestContractGoTSJSONParity(t *testing.T) {
	t.Parallel()

	type contractPair struct {
		name            string
		goType          reflect.Type
		tsInterface     string
		allowMissingTS  map[string]string // go JSON key -> documented justification for intentional omission in TS
		allowExtraInTS  map[string]string // TS key -> documented justification for intentional extra TS field
		skipOmitEmptyTS bool              // skip Go omitempty => TS optional check (only if intentionally required)
	}

	pairs := []contractPair{
		{name: "Snapshot", goType: reflect.TypeFor[Snapshot](), tsInterface: "Snapshot"},
		{name: "PublicFleetSummary", goType: reflect.TypeFor[PublicFleetSummary](), tsInterface: "PublicFleetSummary"},
		{name: "NodeView", goType: reflect.TypeFor[NodeView](), tsInterface: "NodeView"},
		{name: "NodeStats", goType: reflect.TypeFor[metrics.NodeStats](), tsInterface: "NodeStats"},
		{name: "CPUInfo", goType: reflect.TypeFor[metrics.CPUInfo](), tsInterface: "CPUInfo"},
		{name: "MemInfo", goType: reflect.TypeFor[metrics.MemInfo](), tsInterface: "MemInfo"},
		{name: "DiskPartition", goType: reflect.TypeFor[metrics.DiskPartition](), tsInterface: "DiskPartition"},
		{name: "DiskDevice", goType: reflect.TypeFor[metrics.DiskDevice](), tsInterface: "DiskDeviceView"},
		{name: "DiskIO", goType: reflect.TypeFor[metrics.DiskIO](), tsInterface: "DiskIO"},
		{name: "NetworkIO", goType: reflect.TypeFor[metrics.NetworkIO](), tsInterface: "NetworkIO"},
		{name: "GPUInfo", goType: reflect.TypeFor[metrics.GPUInfo](), tsInterface: "GPUInfo"},
		{name: "NetworkTestResult", goType: reflect.TypeFor[metrics.NetworkTestResult](), tsInterface: "NetworkTestResult"},
		{name: "TestSelection", goType: reflect.TypeFor[TestSelection](), tsInterface: "TestSelection"},
		{name: "PublicSettings", goType: reflect.TypeFor[PublicSettings](), tsInterface: "PublicSettings"},
		{name: "SettingsView", goType: reflect.TypeFor[SettingsView](), tsInterface: "SettingsView"},
		{name: "SettingsUpdate", goType: reflect.TypeFor[SettingsUpdate](), tsInterface: "SettingsUpdate"},
		{name: "AdminAuthSettings", goType: reflect.TypeFor[AdminAuthSettings](), tsInterface: "AdminAuthSettings"},
		{name: "OAuth2ProviderSettings", goType: reflect.TypeFor[OAuth2ProviderSettings](), tsInterface: "OAuth2ProviderSettings"},
		{name: "OIDCProviderSettings", goType: reflect.TypeFor[OIDCProviderSettings](), tsInterface: "OIDCProviderSettings"},
		{name: "AISettings", goType: reflect.TypeFor[AISettings](), tsInterface: "AISettings"},
		{name: "AIProviderConfig", goType: reflect.TypeFor[AIProviderConfig](), tsInterface: "AIProviderConfig"},
		{name: "AIProviderProfile", goType: reflect.TypeFor[AIProviderProfile](), tsInterface: "AIProviderProfile"},
		{name: "GroupNode", goType: reflect.TypeFor[GroupNode](), tsInterface: "GroupNode"},
		{name: "GroupMove", goType: reflect.TypeFor[GroupMove](), tsInterface: "GroupMove"},
		{name: "TestCatalogItem", goType: reflect.TypeFor[TestCatalogItem](), tsInterface: "TestCatalogItem"},
		{name: "NotifyChannel", goType: reflect.TypeFor[NotifyChannel](), tsInterface: "NotifyChannel"},
		{name: "ChannelTestResult", goType: reflect.TypeFor[ChannelTestResult](), tsInterface: "ChannelTestResult"},
		{name: "AlertScope", goType: reflect.TypeFor[AlertScope](), tsInterface: "AlertScope"},
		{name: "AlertRule", goType: reflect.TypeFor[AlertRule](), tsInterface: "AlertRule"},
		{name: "AlertRuleStatusView", goType: reflect.TypeFor[AlertRuleStatusView](), tsInterface: "AlertRuleStatusView"},
		{name: "AlertRulePreviewItem", goType: reflect.TypeFor[AlertRulePreviewItem](), tsInterface: "AlertRulePreviewItem"},
		{name: "SystemStatus", goType: reflect.TypeFor[SystemStatus](), tsInterface: "SystemStatusView"},
		{name: "SystemStatusMem", goType: reflect.TypeFor[SystemStatusMem](), tsInterface: "SystemStatusMem"},
		{name: "SystemStatusProcess", goType: reflect.TypeFor[SystemStatusProcess](), tsInterface: "SystemStatusProcess"},
		{name: "SystemStatusHost", goType: reflect.TypeFor[SystemStatusHost](), tsInterface: "SystemStatusHost"},
		{name: "SystemStatusWSClients", goType: reflect.TypeFor[SystemStatusWSClients](), tsInterface: "SystemStatusWSClients"},
		{name: "SystemStatusDataDir", goType: reflect.TypeFor[SystemStatusDataDir](), tsInterface: "SystemStatusDataDir"},
		{name: "SystemStatusAlerts", goType: reflect.TypeFor[SystemStatusAlerts](), tsInterface: "SystemStatusAlerts"},
		{name: "SystemUpdateView", goType: reflect.TypeFor[SystemUpdateView](), tsInterface: "SystemUpdateInfo"},
		{name: "AgentUpdateView", goType: reflect.TypeFor[AgentUpdateView](), tsInterface: "AgentUpdateInfo"},
		{name: "ProbesOverviewResponse", goType: reflect.TypeFor[ProbesOverviewResponse](), tsInterface: "ProbesOverviewResponse"},
		{name: "ProbeTargetOverview", goType: reflect.TypeFor[ProbeTargetOverview](), tsInterface: "ProbeTargetOverview"},
		{name: "ProbeNodeOverview", goType: reflect.TypeFor[ProbeNodeOverview](), tsInterface: "ProbeNodeOverview"},
		{name: "NodeProfileUpdate", goType: reflect.TypeFor[NodeProfileUpdate](), tsInterface: "NodeProfilePayload"},
		{name: "AdminLogEntry", goType: reflect.TypeFor[adminLogEntry](), tsInterface: "AdminLogEntry"},
	}

	for _, target := range contractTargets() {
		t.Run(target.name, func(t *testing.T) {
			t.Parallel()
			parsed := loadParsedTSFiles(t, target.typesPaths)

			for _, tc := range pairs {
				t.Run(tc.name, func(t *testing.T) {
					t.Parallel()

					goFields := extractGoJSONFields(tc.goType)
					tsFields, err := parsed.resolveInterfaceFields(tc.tsInterface, map[string]bool{})
					if err != nil {
						t.Fatalf("resolve TS interface %s: %v", tc.tsInterface, err)
					}
					if len(goFields) == 0 {
						t.Fatalf("Go struct %s yielded 0 JSON fields", tc.goType.Name())
					}

					var missingInTS []string
					var nonOptionalOmitEmpty []string
					for key, gf := range goFields {
						tf, ok := tsFields[key]
						if !ok {
							if reason, allowed := tc.allowMissingTS[key]; !allowed || strings.TrimSpace(reason) == "" {
								missingInTS = append(missingInTS, key)
							}
							continue
						}
						if !tc.skipOmitEmptyTS && gf.OmitEmpty && !tf.Optional {
							nonOptionalOmitEmpty = append(nonOptionalOmitEmpty, key)
						}
					}

					var extraInTS []string
					for key := range tsFields {
						if _, ok := goFields[key]; !ok {
							if reason, allowed := tc.allowExtraInTS[key]; !allowed || strings.TrimSpace(reason) == "" {
								extraInTS = append(extraInTS, key)
							}
						}
					}

					// Ensure allowlists do not go stale once drift is fixed.
					for key := range tc.allowMissingTS {
						if _, ok := tsFields[key]; ok {
							t.Errorf("stale allowMissingTS entry %q on %s: field is now present in TS %s", key, tc.name, tc.tsInterface)
						}
						if _, ok := goFields[key]; !ok {
							t.Errorf("stale allowMissingTS entry %q on %s: field no longer exists on Go %s", key, tc.name, tc.goType.Name())
						}
					}
					for key := range tc.allowExtraInTS {
						if _, ok := goFields[key]; ok {
							t.Errorf("stale allowExtraInTS entry %q on %s: field now exists on Go %s", key, tc.name, tc.goType.Name())
						}
						if _, ok := tsFields[key]; !ok {
							t.Errorf("stale allowExtraInTS entry %q on %s: field no longer exists in TS %s", key, tc.name, tc.tsInterface)
						}
					}

					slices.Sort(missingInTS)
					slices.Sort(extraInTS)
					slices.Sort(nonOptionalOmitEmpty)

					if len(missingInTS) > 0 {
						t.Errorf("Go %s JSON fields missing from TS %s: %v", tc.goType.Name(), tc.tsInterface, missingInTS)
					}
					if len(extraInTS) > 0 {
						t.Errorf("TS %s declares fields absent from Go %s: %v", tc.tsInterface, tc.goType.Name(), extraInTS)
					}
					if len(nonOptionalOmitEmpty) > 0 {
						t.Errorf("Go %s omitempty fields declared non-optional in TS %s: %v", tc.goType.Name(), tc.tsInterface, nonOptionalOmitEmpty)
					}
				})
			}
		})
	}
}

func TestContractGoTSEnumAndConstantParity(t *testing.T) {
	t.Parallel()

	alertMetrics := make([]string, 0, len(alertRuleMetricTable)+1)
	alertMetrics = append(alertMetrics, string(alertMetricOffline))
	for metric := range alertRuleMetricTable {
		alertMetrics = append(alertMetrics, string(metric))
	}

	notifyTypes := make([]string, 0, len(scNotifyTypes))
	for chType := range scNotifyTypes {
		notifyTypes = append(notifyTypes, string(chType))
	}

	logLevelSet := map[string]struct{}{adminLogLevelAll: {}}
	for _, normalized := range scAdminLogLevels {
		logLevelSet[normalized] = struct{}{}
	}
	adminLogLevels := make([]string, 0, len(logLevelSet))
	for lvl := range logLevelSet {
		adminLogLevels = append(adminLogLevels, lvl)
	}

	// Derive authoritative AgentUpdateMode set directly from resolveAgentUpdateMode.
	agentUpdateModes := []string{
		resolveAgentUpdateMode(metrics.NodeStats{OS: "linux"}),
		resolveAgentUpdateMode(metrics.NodeStats{OS: "Windows Server 2022"}),
		resolveAgentUpdateMode(metrics.NodeStats{DeployMode: string(updater.DeployModeDocker)}),
	}

	// Verify all TrafficLimitType values round-trip cleanly through normalizeTrafficLimitType.
	trafficLimitTypes := []string{string(trafficLimitSum), string(trafficLimitMax), string(trafficLimitUp), string(trafficLimitDown)}
	for _, kind := range trafficLimitTypes {
		if got := normalizeTrafficLimitType(TrafficLimitType(kind)); string(got) != kind {
			t.Fatalf("normalizeTrafficLimitType(%q) = %q, want %q", kind, got, kind)
		}
	}

	// Verify all ProbeOverviewRangeKey values are accepted by parsePublicHistoryRange.
	probeOverviewRanges := []string{"1h", "24h", "7d"}
	now := time.Unix(1_700_000_000, 0).UTC()
	for _, key := range probeOverviewRanges {
		got, _, _, err := parsePublicHistoryRange(key, now)
		if err != nil || got != key {
			t.Fatalf("parsePublicHistoryRange(%q) = (%q, %v), want (%q, nil)", key, got, err, key)
		}
	}

	enumChecks := []struct {
		tsType string
		want   []string
	}{
		{
			tsType: "NodeStatus",
			want:   []string{nodeStatusOnline, nodeStatusOffline, nodeStatusWaitingRegistration},
		},
		{
			tsType: "AgentUpdateState",
			want: []string{
				string(agentUpdateStatePending),
				string(agentUpdateStateUpdating),
				string(agentUpdateStateRestarting),
				string(agentUpdateStateSucceeded),
				string(agentUpdateStateFailed),
			},
		},
		{
			tsType: "AgentUpdateMode",
			want:   agentUpdateModes,
		},
		{
			tsType: "NotifyChannelType",
			want:   notifyTypes,
		},
		{
			tsType: "AlertMetric",
			want:   alertMetrics,
		},
		{
			tsType: "AlertOp",
			want:   []string{alertOpGT, alertOpLT},
		},
		{
			tsType: "AlertRepeat",
			want:   []string{alertRepeatOnce, alertRepeatBackoff},
		},
		{
			tsType: "AlertScopeMode",
			want:   []string{string(alertScopeAll), string(alertScopeInclude)},
		},
		{
			tsType: "AlertRulePreviewState",
			want:   []string{rulePreviewPass, rulePreviewFail, rulePreviewUnknown},
		},
		{
			tsType: "TrafficLimitType",
			want:   trafficLimitTypes,
		},
		{
			tsType: "ProbeType",
			want:   []string{"icmp", "tcp"},
		},
		{
			tsType: "NetworkTestStatus",
			want:   []string{"ok", "error", "timeout"},
		},
		{
			tsType: "SnapshotType",
			want:   []string{"snapshot"},
		},
		{
			tsType: "OAuthLoginProviderType",
			want:   []string{"oauth2", "oidc"},
		},
		{
			tsType: "AdminLogLevel",
			want:   adminLogLevels,
		},
		{
			tsType: "ProbeOverviewRangeKey",
			want:   probeOverviewRanges,
		},
	}

	alertSpecRe := regexp.MustCompile(`(?s)export\s+const\s+ALERT_METRIC_SPECS\b[^=]*=\s*\[(.*?)\](?:\s+as\s+const)?\s*;`)

	for _, target := range contractTargets() {
		t.Run(target.name, func(t *testing.T) {
			t.Parallel()
			parsed := loadParsedTSFiles(t, target.typesPaths)

			for _, tc := range enumChecks {
				t.Run("Union/"+tc.tsType, func(t *testing.T) {
					t.Parallel()

					got, err := parsed.resolveStringUnion(tc.tsType, map[string]bool{})
					if err != nil {
						t.Fatalf("resolveStringUnion(%s): %v", tc.tsType, err)
					}
					want := slices.Clone(tc.want)
					slices.Sort(want)
					want = slices.Compact(want)
					if !slices.Equal(got, want) {
						t.Fatalf("TS union %s = %v, want Go constants %v", tc.tsType, got, want)
					}
				})
			}

			t.Run("SharedConstants/AlertRules", func(t *testing.T) {
				t.Parallel()

				raw, err := os.ReadFile(target.alertRulesPath)
				if err != nil {
					t.Fatalf("read %s failed: %v", target.alertRulesPath, err)
				}
				src := stripTSComments(string(raw))

				// 1. OFFLINE_ALERT_RULE_ID parity
				offlineMatch := regexp.MustCompile(`export\s+const\s+OFFLINE_ALERT_RULE_ID\s*=\s*"([^"]+)"`).FindStringSubmatch(src)
				if offlineMatch == nil || offlineMatch[1] != offlineAlertRuleID {
					t.Fatalf("OFFLINE_ALERT_RULE_ID in %s = %v, want %q", target.alertRulesPath, offlineMatch, offlineAlertRuleID)
				}

				// 2. DEFAULT_ALERT_RULE_RATIO parity against Go builtinOfflineAlertRule / normalizeAlertRule
				ratioMatch := regexp.MustCompile(`export\s+const\s+DEFAULT_ALERT_RULE_RATIO\s*=\s*([0-9]+(?:\.[0-9]+)?)`).FindStringSubmatch(src)
				if ratioMatch == nil {
					t.Fatalf("DEFAULT_ALERT_RULE_RATIO not found in %s", target.alertRulesPath)
				}
				tsRatio, err := strconv.ParseFloat(ratioMatch[1], 64)
				if err != nil {
					t.Fatalf("parse DEFAULT_ALERT_RULE_RATIO %q: %v", ratioMatch[1], err)
				}
				goDefaultRatio := builtinOfflineAlertRule(defaultAlertOfflineSec).Ratio
				if tsRatio != goDefaultRatio {
					t.Fatalf("DEFAULT_ALERT_RULE_RATIO = %v, want Go default %v", tsRatio, goDefaultRatio)
				}

				// 3. DEFAULT_EXPIRY_LEAD_DAYS parity against Go defaultExpiryLeadDays
				leadMatch := regexp.MustCompile(`const\s+DEFAULT_EXPIRY_LEAD_DAYS\s*=\s*\[([^\]]+)\]`).FindStringSubmatch(src)
				if leadMatch == nil {
					t.Fatalf("DEFAULT_EXPIRY_LEAD_DAYS not found in %s", target.alertRulesPath)
				}
				var tsLeadDays []int
				for part := range strings.SplitSeq(leadMatch[1], ",") {
					trimmed := strings.TrimSpace(part)
					if trimmed == "" {
						continue
					}
					v, perr := strconv.Atoi(trimmed)
					if perr != nil {
						t.Fatalf("parse DEFAULT_EXPIRY_LEAD_DAYS item %q: %v", trimmed, perr)
					}
					tsLeadDays = append(tsLeadDays, v)
				}
				if !slices.Equal(tsLeadDays, defaultExpiryLeadDays) {
					t.Fatalf("DEFAULT_EXPIRY_LEAD_DAYS = %v, want Go %v", tsLeadDays, defaultExpiryLeadDays)
				}

				// 4. ALERT_METRIC_SPECS metric set parity against Go alertRuleMetricTable
				specArrayMatch := alertSpecRe.FindStringSubmatch(src)
				if specArrayMatch == nil {
					t.Fatalf("could not bound ALERT_METRIC_SPECS array in %s", target.alertRulesPath)
				}
				specArray := specArrayMatch[1]
				valRe := regexp.MustCompile(`\{\s*value:\s*"([^"]+)"`)
				var tsSpecMetrics []string
				for _, m := range valRe.FindAllStringSubmatch(specArray, -1) {
					tsSpecMetrics = append(tsSpecMetrics, m[1])
				}
				slices.Sort(tsSpecMetrics)

				goTableMetrics := make([]string, 0, len(alertRuleMetricTable))
				for metric := range alertRuleMetricTable {
					goTableMetrics = append(goTableMetrics, string(metric))
				}
				slices.Sort(goTableMetrics)

				if !slices.Equal(tsSpecMetrics, goTableMetrics) {
					t.Fatalf("ALERT_METRIC_SPECS values = %v, want Go alertRuleMetricTable keys %v", tsSpecMetrics, goTableMetrics)
				}

				// 5. ruleRecoverRatioPct formula parity against Go sfEnsureRuleEvalCacheLocked recoverRatio
				if !strings.Contains(src, "Math.min(1 - ratio, ratio / 2)") {
					t.Fatalf("ruleRecoverRatioPct in %s must match Go recoverRatio formula min(1-ratio, ratio/2)", target.alertRulesPath)
				}
				testRatios := []float64{0.2, 0.5, 0.7, 0.85, 1.0}
				rules := make([]AlertRule, 0, len(testRatios))
				for i, r := range testRatios {
					rules = append(rules, AlertRule{
						ID:          fmt.Sprintf("r_ratio_%d", i),
						Name:        "ratio-check",
						Enabled:     true,
						Metric:      alertMetricCPU,
						Op:          alertOpGT,
						Threshold:   80,
						DurationSec: 300,
						Ratio:       r,
						Scope:       AlertScope{Mode: alertScopeAll},
						Repeat:      alertRepeatOnce,
					})
				}
				st := &Store{
					settings: Settings{AlertRules: rules},
					nodes:    map[string]NodeState{},
				}
				compiled := st.sfEnsureRuleEvalCacheLocked()
				if len(compiled.thresholdRules) != len(testRatios) {
					t.Fatalf("expected %d compiled threshold rules, got %d", len(testRatios), len(compiled.thresholdRules))
				}
				for i, cr := range compiled.thresholdRules {
					r := testRatios[i]
					tsPct := int(math.Round(math.Min(1-r, r/2) * 100))
					goPct := int(math.Round(cr.recoverRatio * 100))
					if tsPct != goPct {
						t.Fatalf("ratio=%v: TS ruleRecoverRatioPct=%d%% != Go compiled recoverRatio=%d%% (raw=%v)", r, tsPct, goPct, cr.recoverRatio)
					}
				}
			})

			t.Run("SharedConstants/BasicSettingsValidation", func(t *testing.T) {
				t.Parallel()

				raw, err := os.ReadFile(target.validationPath)
				if err != nil {
					t.Fatalf("read %s failed: %v", target.validationPath, err)
				}
				src := stripTSComments(string(raw))
				m := regexp.MustCompile(`export\s+const\s+MAX_LOGIN_DURATION_MINUTES\s*=\s*(\d+)`).FindStringSubmatch(src)
				if m == nil {
					t.Fatalf("MAX_LOGIN_DURATION_MINUTES not found in %s", target.validationPath)
				}
				minutes, err := strconv.Atoi(m[1])
				if err != nil {
					t.Fatalf("parse MAX_LOGIN_DURATION_MINUTES %q: %v", m[1], err)
				}
				if int64(minutes)*60 != maxDurationSettingSec {
					t.Fatalf("MAX_LOGIN_DURATION_MINUTES (%d * 60 = %d) != Go maxDurationSettingSec (%d)", minutes, int64(minutes)*60, maxDurationSettingSec)
				}
			})
		})
	}
}

func TestContractTSParserSelfTest(t *testing.T) {
	t.Parallel()

	sample := `
// interface IgnoredComment { bogus: string; }
export type BaseKind = "a" | "b";
export type ExtendedKind = BaseKind | "c";

interface BaseDTO {
  id: string;
  nested?: {
    inner_only?: number;
  };
}

export interface ChildDTO extends BaseDTO {
  /* comment_field?: string; */
  "quoted_field"?: boolean;
  readonly count: number;
}
`
	parsed, err := parseTSTypesSource(sample)
	if err != nil {
		t.Fatalf("parseTSTypesSource failed: %v", err)
	}
	if _, ok := parsed.Interfaces["IgnoredComment"]; ok {
		t.Fatalf("commented-out interface should not be parsed")
	}
	fields, err := parsed.resolveInterfaceFields("ChildDTO", map[string]bool{})
	if err != nil {
		t.Fatalf("resolveInterfaceFields(ChildDTO): %v", err)
	}
	wantFields := map[string]bool{
		"id":           false,
		"nested":       true,
		"quoted_field": true,
		"count":        false,
	}
	if len(fields) != len(wantFields) {
		t.Fatalf("parsed fields = %+v, want %+v", fields, wantFields)
	}
	for k, wantOpt := range wantFields {
		got, ok := fields[k]
		if !ok || got.Optional != wantOpt {
			t.Fatalf("field %q = %+v (ok=%v), want optional=%v", k, got, ok, wantOpt)
		}
	}
	gotUnion, err := parsed.resolveStringUnion("ExtendedKind", map[string]bool{})
	if err != nil {
		t.Fatalf("resolveStringUnion(ExtendedKind): %v", err)
	}
	if !slices.Equal(gotUnion, []string{"a", "b", "c"}) {
		t.Fatalf("ExtendedKind = %v, want [a b c]", gotUnion)
	}
}
