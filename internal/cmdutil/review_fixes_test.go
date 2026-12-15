package cmdutil

import "testing"

func TestValidateHTTPURLAndAdminPathHardening(t *testing.T) {
	for _, good := range []string{
		"https://demo.example.com",
		"https://demo.example.com/vitals",
		"http://[2001:db8::1]:25012/sub",
	} {
		if err := ValidateHTTPURL(good); err != nil {
			t.Fatalf("ValidateHTTPURL(%q) unexpected error: %v", good, err)
		}
	}
	for _, bad := range []string{
		"https://user:pass@demo.example.com",
		"https://demo.example.com?token=1",
		"https://demo.example.com/vitals#hash",
	} {
		if err := ValidateHTTPURL(bad); err == nil {
			t.Fatalf("ValidateHTTPURL(%q) expected error", bad)
		}
	}
	if _, err := ValidateAdminPath("/%2525252e%2525252e/secret"); err == nil {
		t.Fatalf("ValidateAdminPath expected error on multi-encoded percent sequence")
	}
}
