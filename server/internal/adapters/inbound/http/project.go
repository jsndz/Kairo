package http

import (
	"fmt"
	nethttp "net/http"

	domErrors "server/internal/domain/errors"
)

func (a *API) handleHealth(w nethttp.ResponseWriter, r *nethttp.Request) {
	if a.healthCheck != nil {
		if err := a.healthCheck(r.Context()); err != nil {
			a.reply(w, r, nethttp.StatusServiceUnavailable, nil, fmt.Errorf("%w: %v", domErrors.ErrUnavailable, err))
			return
		}
	}
	a.reply(w, r, nethttp.StatusOK, map[string]string{"status": "ok"}, nil)
}
