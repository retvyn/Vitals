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

		httpIdents := make(map[string]struct{})
		for _, imp := range fileAST.Imports {
			importPath, unqErr := strconv.Unquote(imp.Path.Value)
			if unqErr != nil || importPath != "net/http" {
				continue
			}
			if imp.Name != nil {
				switch imp.Name.Name {
				case "_", ".":
					continue
				default:
					httpIdents[imp.Name.Name] = struct{}{}
				}
			} else {
				httpIdents["http"] = struct{}{}
			}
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
