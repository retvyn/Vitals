package main

import "testing"

func TestResolveServerListenAddrs(t *testing.T) {
	tests := []struct {
		name         string
		isDocker     bool
		listen       string
		publicListen string
		splitPort    bool
		wantAddr     string
		wantPublic   string
		wantErr      bool
	}{
		{
			name:     "docker single port fixed ignores custom listen",
			isDocker: true,
			listen:   "8080",
			wantAddr: ":25012",
		},
		{
			name:         "docker single port ignores custom public listen when splitPort false",
			isDocker:     true,
			listen:       "9000",
			publicListen: "9001",
			splitPort:    false,
			wantAddr:     ":25012",
			wantPublic:   "",
		},
		{
			name:         "docker split port fixed to 25012 and 25013",
			isDocker:     true,
			listen:       "8080",
			publicListen: "9090",
			splitPort:    true,
			wantAddr:     ":25012",
			wantPublic:   ":25013",
		},
		{
			name:       "binary default pure port",
			isDocker:   false,
			listen:     "25012",
			wantAddr:   ":25012",
			wantPublic: "",
		},
		{
			name:       "binary split port opens 25013 on matching host",
			isDocker:   false,
			listen:     "127.0.0.1:25012",
			splitPort:  true,
			wantAddr:   "127.0.0.1:25012",
			wantPublic: "127.0.0.1:25013",
		},
		{
			name:       "binary split port wildcard opens :25013",
			isDocker:   false,
			listen:     "25012",
			splitPort:  true,
			wantAddr:   ":25012",
			wantPublic: ":25013",
		},
		{
			name:         "binary explicit public pure port",
			isDocker:     false,
			listen:       "25012",
			publicListen: "25015",
			wantAddr:     ":25012",
			wantPublic:   ":25015",
		},
		{
			name:      "binary split port conflict rejected",
			isDocker:  false,
			listen:    "25013",
			splitPort: true,
			wantErr:   true,
		},
		{
			name:         "binary explicit public listen equal to admin listen rejected",
			isDocker:     false,
			listen:       "25012",
			publicListen: ":25012",
			wantErr:      true,
		},
	}

	for _, tc := range tests {
		t.Run(tc.name, func(t *testing.T) {
			addr, pub, err := resolveServerListenAddrs(tc.isDocker, tc.listen, tc.publicListen, tc.splitPort)
			if tc.wantErr {
				if err == nil {
					t.Fatalf("expected error, got addr=%q pub=%q", addr, pub)
				}
				return
			}
			if err != nil {
				t.Fatalf("unexpected error: %v", err)
			}
			if addr != tc.wantAddr || pub != tc.wantPublic {
				t.Fatalf("got (%q, %q), want (%q, %q)", addr, pub, tc.wantAddr, tc.wantPublic)
			}
		})
	}
}
