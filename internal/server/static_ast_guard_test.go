package server

import (
	"go/ast"
	"go/parser"
	"go/token"
	"io/fs"
	"path/filepath"
	"strconv"
	"strings"
	"testing"
)

func collectProductionGoFiles(t *testing.T) []string {
	t.Helper()

	roots := []string{"../../cmd", "../../internal"}
	var files []string
	for _, root := range roots {
		err := filepath.WalkDir(root, func(p string, d fs.DirEntry, walkErr error) error {
			if walkErr != nil {
				return walkErr
			}
			if d.IsDir() {
				name := d.Name()
				if name == "node_modules" || name == "dist" || name == ".git" {
					return filepath.SkipDir
				}
				return nil
			}
			if !strings.HasSuffix(d.Name(), ".go") || strings.HasSuffix(d.Name(), "_test.go") {
				return nil
			}
			files = append(files, p)
			return nil
		})
		if err != nil {
			t.Fatalf("walk %s failed: %v", root, err)
		}
	}
	if len(files) == 0 {
		t.Fatalf("expected non-empty production Go file set across %v", roots)
	}
	return files
}

func repoRelGoPath(filePath string) string {
	slash := filepath.ToSlash(filepath.Clean(filePath))
	for _, prefix := range []string{"../../", "../"} {
		if trimmed, ok := strings.CutPrefix(slash, prefix); ok {
			return trimmed
		}
	}
	return slash
}

func collectImportAliases(fileAST *ast.File, targetImport string) (map[string]struct{}, []token.Pos) {
	aliases := make(map[string]struct{})
	var dotImports []token.Pos
	for _, imp := range fileAST.Imports {
		importPath, err := strconv.Unquote(imp.Path.Value)
		if err != nil || importPath != targetImport {
			continue
		}
		if imp.Name != nil {
			switch imp.Name.Name {
			case "_":
				continue
			case ".":
				dotImports = append(dotImports, imp.Pos())
			default:
				aliases[imp.Name.Name] = struct{}{}
			}
		} else {
			base := importPath
			if idx := strings.LastIndexByte(base, '/'); idx >= 0 {
				base = base[idx+1:]
			}
			aliases[base] = struct{}{}
		}
	}
	return aliases, dotImports
}

func TestStaticASTNoDefaultHTTPClientBypass(t *testing.T) {
	t.Parallel()

	forbidden := map[string]struct{}{
		"DefaultClient":    {},
		"DefaultTransport": {},
		"Get":              {},
		"Head":             {},
		"Post":             {},
		"PostForm":         {},
	}

	files := collectProductionGoFiles(t)
	fset := token.NewFileSet()
	var violations []string

	for _, filePath := range files {
		fileAST, err := parser.ParseFile(fset, filePath, nil, 0)
		if err != nil {
			t.Fatalf("parse %s failed: %v", filePath, err)
		}

		httpIdents, dotImports := collectImportAliases(fileAST, "net/http")
		for _, pos := range dotImports {
			violations = append(violations, fset.Position(pos).String()+": forbidden dot-import of \"net/http\" (bypasses AST HTTP client safety guard)")
		}
		if len(httpIdents) == 0 {
			continue
		}

		ast.Inspect(fileAST, func(n ast.Node) bool {
			sel, ok := n.(*ast.SelectorExpr)
			if !ok {
				return true
			}
			ident, ok := sel.X.(*ast.Ident)
			if !ok {
				return true
			}
			if _, isHTTP := httpIdents[ident.Name]; !isHTTP {
				return true
			}
			if _, banned := forbidden[sel.Sel.Name]; banned {
				pos := fset.Position(sel.Pos())
				violations = append(violations, pos.String()+": forbidden "+ident.Name+"."+sel.Sel.Name+" (use explicit netguard/timeout-configured http.Client)")
			}
			return true
		})
	}

	if len(violations) > 0 {
		t.Fatalf("SSRF/HTTP client AST guard violations:\n%s", strings.Join(violations, "\n"))
	}
}

func TestStaticASTNoImplicitHTTPServeWithoutTimeouts(t *testing.T) {
	t.Parallel()

	forbidden := map[string]struct{}{
		"ListenAndServe":    {},
		"ListenAndServeTLS": {},
		"Serve":             {},
		"ServeTLS":          {},
	}

	files := collectProductionGoFiles(t)
	fset := token.NewFileSet()
	var violations []string

	for _, filePath := range files {
		fileAST, err := parser.ParseFile(fset, filePath, nil, 0)
		if err != nil {
			t.Fatalf("parse %s failed: %v", filePath, err)
		}
		httpIdents, dotImports := collectImportAliases(fileAST, "net/http")
		for _, pos := range dotImports {
			violations = append(violations, fset.Position(pos).String()+": forbidden dot-import of \"net/http\" (bypasses AST HTTP client safety guard)")
		}
		if len(httpIdents) == 0 {
			continue
		}
		ast.Inspect(fileAST, func(n ast.Node) bool {
			sel, ok := n.(*ast.SelectorExpr)
			if !ok {
				return true
			}
			ident, ok := sel.X.(*ast.Ident)
			if !ok {
				return true
			}
			if _, isHTTP := httpIdents[ident.Name]; !isHTTP {
				return true
			}
			if _, banned := forbidden[sel.Sel.Name]; banned {
				pos := fset.Position(sel.Pos())
				violations = append(violations, pos.String()+": forbidden "+ident.Name+"."+sel.Sel.Name+" (use explicit &http.Server{ReadHeaderTimeout: ...})")
			}
			return true
		})
	}

	if len(violations) > 0 {
		t.Fatalf("HTTP server timeout AST guard violations:\n%s", strings.Join(violations, "\n"))
	}
}

func TestStaticASTNoBuiltinPrintLeftovers(t *testing.T) {
	t.Parallel()

	files := collectProductionGoFiles(t)
	fset := token.NewFileSet()
	var violations []string

	for _, filePath := range files {
		fileAST, err := parser.ParseFile(fset, filePath, nil, 0)
		if err != nil {
			t.Fatalf("parse %s failed: %v", filePath, err)
		}

		ast.Inspect(fileAST, func(n ast.Node) bool {
			call, ok := n.(*ast.CallExpr)
			if !ok {
				return true
			}
			ident, ok := call.Fun.(*ast.Ident)
			if !ok {
				return true
			}
			if ident.Name == "print" || ident.Name == "println" {
				pos := fset.Position(call.Pos())
				violations = append(violations, pos.String()+": forbidden builtin "+ident.Name+"() (use structured/sanitized logger)")
			}
			return true
		})
	}

	if len(violations) > 0 {
		t.Fatalf("builtin print AST guard violations:\n%s", strings.Join(violations, "\n"))
	}
}

func TestStaticASTNoFmtPrintInInternalPackages(t *testing.T) {
	t.Parallel()

	forbidden := map[string]struct{}{
		"Print":   {},
		"Printf":  {},
		"Println": {},
	}

	files := collectProductionGoFiles(t)
	fset := token.NewFileSet()
	var violations []string

	for _, filePath := range files {
		rel := repoRelGoPath(filePath)
		if !strings.HasPrefix(rel, "internal/") {
			continue
		}
		fileAST, err := parser.ParseFile(fset, filePath, nil, 0)
		if err != nil {
			t.Fatalf("parse %s failed: %v", filePath, err)
		}
		fmtIdents, dotImports := collectImportAliases(fileAST, "fmt")
		for _, pos := range dotImports {
			violations = append(violations, fset.Position(pos).String()+": forbidden dot-import of \"fmt\" in internal package (bypasses AST fmt.Print guard)")
		}
		if len(fmtIdents) == 0 {
			continue
		}
		ast.Inspect(fileAST, func(n ast.Node) bool {
			sel, ok := n.(*ast.SelectorExpr)
			if !ok {
				return true
			}
			ident, ok := sel.X.(*ast.Ident)
			if !ok {
				return true
			}
			if _, isFmt := fmtIdents[ident.Name]; !isFmt {
				return true
			}
			if _, banned := forbidden[sel.Sel.Name]; banned {
				pos := fset.Position(sel.Pos())
				violations = append(violations, pos.String()+": forbidden "+ident.Name+"."+sel.Sel.Name+" in internal package (CLI stdout belongs in cmd/; use logger)")
			}
			return true
		})
	}

	if len(violations) > 0 {
		t.Fatalf("internal fmt.Print AST guard violations:\n%s", strings.Join(violations, "\n"))
	}
}

func TestStaticASTNoUnsafeOutsideWindows(t *testing.T) {
	t.Parallel()

	files := collectProductionGoFiles(t)
	fset := token.NewFileSet()
	var violations []string

	for _, filePath := range files {
		rel := repoRelGoPath(filePath)
		if strings.HasSuffix(rel, "_windows.go") {
			continue
		}
		fileAST, err := parser.ParseFile(fset, filePath, nil, parser.ImportsOnly)
		if err != nil {
			t.Fatalf("parse %s failed: %v", filePath, err)
		}
		for _, imp := range fileAST.Imports {
			importPath, unqErr := strconv.Unquote(imp.Path.Value)
			if unqErr == nil && importPath == "unsafe" {
				pos := fset.Position(imp.Pos())
				violations = append(violations, pos.String()+": forbidden import \"unsafe\" outside *_windows.go")
			}
		}
	}

	if len(violations) > 0 {
		t.Fatalf("unsafe import AST guard violations:\n%s", strings.Join(violations, "\n"))
	}
}

func TestStaticASTImportBoundariesDAG(t *testing.T) {
	t.Parallel()

	hasInternalPrefix := func(imp, prefix string) bool {
		return imp == prefix || strings.HasPrefix(imp, prefix+"/")
	}

	files := collectProductionGoFiles(t)
	fset := token.NewFileSet()
	var violations []string

	for _, filePath := range files {
		rel := repoRelGoPath(filePath)
		fileAST, err := parser.ParseFile(fset, filePath, nil, parser.ImportsOnly)
		if err != nil {
			t.Fatalf("parse %s failed: %v", filePath, err)
		}

		for _, imp := range fileAST.Imports {
			importPath, unqErr := strconv.Unquote(imp.Path.Value)
			if unqErr != nil || !hasInternalPrefix(importPath, "vitals/internal") {
				continue
			}
			pos := fset.Position(imp.Pos()).String()
			switch {
			case strings.HasPrefix(rel, "internal/netguard/") ||
				strings.HasPrefix(rel, "internal/cmdutil/") ||
				strings.HasPrefix(rel, "internal/updater/"):
				violations = append(violations, pos+": leaf package "+rel+" must not import "+importPath)
			case strings.HasPrefix(rel, "internal/metrics/"):
				if importPath != "vitals/internal/cmdutil" {
					violations = append(violations, pos+": internal/metrics may only import vitals/internal/cmdutil, got "+importPath)
				}
			case strings.HasPrefix(rel, "internal/agentrpc/") ||
				strings.HasPrefix(rel, "internal/server/history/"):
				if importPath != "vitals/internal/metrics" {
					violations = append(violations, pos+": "+rel+" may only import vitals/internal/metrics, got "+importPath)
				}
			case strings.HasPrefix(rel, "internal/agent/") || strings.HasPrefix(rel, "cmd/agent/"):
				if hasInternalPrefix(importPath, "vitals/internal/server") {
					violations = append(violations, pos+": "+rel+" must not import "+importPath)
				}
			case strings.HasPrefix(rel, "internal/server/") || strings.HasPrefix(rel, "cmd/server/"):
				if hasInternalPrefix(importPath, "vitals/internal/agent") {
					violations = append(violations, pos+": "+rel+" must not import "+importPath)
				}
			}
		}
	}

	if len(violations) > 0 {
		t.Fatalf("package import boundary AST guard violations:\n%s", strings.Join(violations, "\n"))
	}
}
