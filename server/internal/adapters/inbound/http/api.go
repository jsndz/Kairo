package http

import (
	"context"
	"log/slog"
	nethttp "net/http"
	"os"
	"path/filepath"
	"strings"
	"time"

	"server/internal/domain/asset"
	domErrors "server/internal/domain/errors"
	"server/internal/domain/timeline"
	"server/internal/ports"
)

// Broadcaster delivers real-time notifications to connected clients.
type Broadcaster interface {
	BroadcastOperation(projectID string, edit timeline.Edit, state ports.State, author string)
	BroadcastProjectAsset(projectID string, a asset.Asset)
	BroadcastProjectAssetDeleted(projectID, id string)
}

// WSHandler combines WebSocket serving and room broadcasting.
type WSHandler interface {
	Broadcaster
	ServeWs(w nethttp.ResponseWriter, r *nethttp.Request)
}

// Options configures optional cloud/production HTTP behaviors.
type Options struct {
	AllowedOrigins []string
	StaticDir      string
	HealthCheck    func(context.Context) error
}

// API provides the HTTP transport layer for Kairo.
type API struct {
	manager        ports.ProjectManager
	exportSvc      ports.ExportService
	log            *slog.Logger
	broadcaster    Broadcaster
	allowedOrigins map[string]struct{}
	allowAllOrigin bool
	healthCheck    func(context.Context) error
}

// New registers API routes, applies middleware, and returns an nethttp.Handler.
func New(manager ports.ProjectManager, exportSvc ports.ExportService, wsHandler WSHandler, logger *slog.Logger) nethttp.Handler {
	return NewWithOptions(manager, exportSvc, wsHandler, logger, Options{})
}

// NewWithOptions registers API routes with optional CORS, static SPA serving, and readiness checks.
func NewWithOptions(
	manager ports.ProjectManager,
	exportSvc ports.ExportService,
	wsHandler WSHandler,
	logger *slog.Logger,
	opts Options,
) nethttp.Handler {
	var broadcaster Broadcaster
	if wsHandler != nil {
		broadcaster = wsHandler
	}
	origins := make(map[string]struct{}, len(opts.AllowedOrigins))
	allowAll := false
	for _, origin := range opts.AllowedOrigins {
		trimmed := strings.TrimSpace(origin)
		if trimmed == "" {
			continue
		}
		if trimmed == "*" {
			allowAll = true
			continue
		}
		origins[trimmed] = struct{}{}
	}
	a := &API{
		manager:        manager,
		exportSvc:      exportSvc,
		log:            logger,
		broadcaster:    broadcaster,
		allowedOrigins: origins,
		allowAllOrigin: allowAll,
		healthCheck:    opts.HealthCheck,
	}
	mux := nethttp.NewServeMux()

	// Health check
	mux.HandleFunc("GET /api/health", a.handleHealth)

	// Isolated Rooms & Project-scoped Routes
	mux.HandleFunc("POST /api/rooms", a.handleCreateRoom)
	mux.HandleFunc("POST /api/projects", a.handleCreateProject)
	mux.HandleFunc("GET /api/projects/{projectId}", a.handleGetProjectByID)
	mux.HandleFunc("DELETE /api/projects/{projectId}", a.handleDeleteProjectByID)

	mux.HandleFunc("POST /api/projects/{projectId}/operations", a.handleCommitOperationByProject)
	mux.HandleFunc("POST /api/projects/{projectId}/assets", a.handleRegisterAssetByProject)
	mux.HandleFunc("POST /api/projects/{projectId}/assets/{id}/upload", a.handleBeginUploadByProject)
	mux.HandleFunc("POST /api/projects/{projectId}/assets/{id}/complete", a.handleCompleteUploadByProject)
	mux.HandleFunc("POST /api/projects/{projectId}/assets/{id}/fail", a.handleFailUploadByProject)
	mux.HandleFunc("GET /api/projects/{projectId}/assets/{id}/content", a.handleAssetContentByProject)
	mux.HandleFunc("DELETE /api/projects/{projectId}/assets/{id}", a.handleDeleteAssetByProject)

	// WebSocket real-time sync (strictly project-scoped, calls ServeWs directly)
	if wsHandler != nil {
		mux.HandleFunc("GET /api/projects/{projectId}/ws", wsHandler.ServeWs)
	}

	// Export lifecycle
	if exportSvc != nil {
		mux.HandleFunc("POST /api/projects/{projectId}/exports", a.handleCreateExportByProject)
		mux.HandleFunc("GET /api/exports/{id}", a.handleGetExport)
		mux.HandleFunc("POST /api/exports/{id}/cancel", a.handleCancelExport)
		mux.HandleFunc("POST /api/exports/{id}/retry", a.handleRetryExport)
		mux.HandleFunc("GET /api/exports/{id}/download", a.handleDownloadExport)
	}

	if opts.StaticDir != "" {
		mux.Handle("/", spaHandler(opts.StaticDir))
	}

	return a.withMiddleware(mux)
}

func (a *API) isAllowedOrigin(origin string) bool {
	if origin == "" {
		return false
	}
	if a.allowAllOrigin {
		return true
	}
	_, ok := a.allowedOrigins[origin]
	return ok
}

func (a *API) withMiddleware(next nethttp.Handler) nethttp.Handler {
	return nethttp.HandlerFunc(func(w nethttp.ResponseWriter, r *nethttp.Request) {
		w.Header().Set("Cache-Control", "no-store")
		w.Header().Set("X-Content-Type-Options", "nosniff")
		w.Header().Set("Referrer-Policy", "strict-origin-when-cross-origin")
		w.Header().Set("X-Frame-Options", "SAMEORIGIN")

		origin := r.Header.Get("Origin")
		originAllowed := a.isAllowedOrigin(origin)
		if originAllowed {
			if a.allowAllOrigin {
				w.Header().Set("Access-Control-Allow-Origin", "*")
			} else {
				w.Header().Set("Access-Control-Allow-Origin", origin)
				w.Header().Add("Vary", "Origin")
			}
			w.Header().Set("Access-Control-Allow-Methods", "GET, POST, DELETE, OPTIONS")
			w.Header().Set("Access-Control-Allow-Headers", "Content-Type, Authorization")
		}

		if r.Method == nethttp.MethodOptions {
			if origin != "" && !originAllowed {
				w.WriteHeader(nethttp.StatusForbidden)
				return
			}
			w.WriteHeader(nethttp.StatusNoContent)
			return
		}

		if r.Method == nethttp.MethodPost && r.Header.Get("Sec-Fetch-Site") == "cross-site" && !originAllowed {
			a.reply(w, r, 0, nil, domErrors.ErrInvalid)
			return
		}

		ctx, cancel := context.WithTimeout(r.Context(), 25*time.Second)
		defer cancel()

		next.ServeHTTP(w, r.WithContext(ctx))
	})
}

func spaHandler(dir string) nethttp.Handler {
	fs := nethttp.FileServer(nethttp.Dir(dir))
	indexPath := filepath.Join(dir, "index.html")
	return nethttp.HandlerFunc(func(w nethttp.ResponseWriter, r *nethttp.Request) {
		if strings.HasPrefix(r.URL.Path, "/api/") {
			nethttp.NotFound(w, r)
			return
		}
		clean := filepath.Clean(strings.TrimPrefix(r.URL.Path, "/"))
		target := filepath.Join(dir, clean)
		if info, err := os.Stat(target); err == nil && !info.IsDir() {
			if strings.HasPrefix(r.URL.Path, "/assets/") {
				w.Header().Set("Cache-Control", "public, max-age=31536000, immutable")
			} else {
				w.Header().Del("Cache-Control")
			}
			fs.ServeHTTP(w, r)
			return
		}
		nethttp.ServeFile(w, r, indexPath)
	})
}
