package main

import (
	"testing"
	"time"

	"vitals/internal/agent"
)

func TestValidateAgentStartupConfig(t *testing.T) {
	t.Parallel()

	tests := []struct {
		name      string
		cfg       agent.Config
		wantURL   string
		wantError bool
	}{
		{
			name:      "empty server url rejected",
			cfg:       agent.Config{ServerURL: "  ", Interval: time.Second},
			wantError: true,
		},
		{
			name:      "non-http scheme rejected",
			cfg:       agent.Config{ServerURL: "ftp://example.com", Interval: time.Second},
			wantError: true,
		},
		{
			name:      "query string rejected",
			cfg:       agent.Config{ServerURL: "https://monitor.example.com?token=1", Interval: time.Second},
			wantError: true,
		},
		{
			name:      "interval below minimum rejected",
			cfg:       agent.Config{ServerURL: "https://monitor.example.com", Interval: 100 * time.Millisecond},
			wantError: true,
		},
		{
			name:    "valid https url accepted",
			cfg:     agent.Config{ServerURL: "  https://monitor.example.com:25013  ", Interval: time.Second},
			wantURL: "https://monitor.example.com:25013",
		},
		{
			name:    "unbracketed ipv6 url canonicalized",
			cfg:     agent.Config{ServerURL: "http://2001:db8::1:25013", Interval: minAgentInterval},
			wantURL: "http://[2001:db8::1]:25013",
		},
	}

	for _, tc := range tests {
		t.Run(tc.name, func(t *testing.T) {
			t.Parallel()
			cfg := tc.cfg
			err := validateAgentStartupConfig(&cfg)
			if tc.wantError {
				if err == nil {
					t.Fatalf("expected error for %+v, got nil (url=%q)", tc.cfg, cfg.ServerURL)
				}
				return
			}
			if err != nil {
				t.Fatalf("unexpected error: %v", err)
			}
			if cfg.ServerURL != tc.wantURL {
				t.Fatalf("ServerURL = %q, want %q", cfg.ServerURL, tc.wantURL)
			}
		})
	}
}
