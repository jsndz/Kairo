# Backend Internal Architecture (`server/internal`)

Kairo's backend follows **Hexagonal Architecture (Ports & Adapters)** to keep business rules independent of databases, HTTP, WebSockets, and FFmpeg.

---

## 1. The 4 Layers at a Glance

| Layer | Purpose | Depends On |
| :--- | :--- | :--- |
| **`domain/`** | Pure data models, validation rules, and timeline math. Zero network or storage code. | Nothing (stdlib only) |
| **`ports/`** | Interfaces defining what `app/` needs from storage, media rendering, and rooms. | `domain/` |
| **`app/`** | Application brains: orchestrates project state, collaboration locks, and export queues. | `domain/`, `ports/` |
| **`adapters/`** | Outside-world integrations: HTTP/WebSocket (`inbound/`) and SQLite/MinIO/FFmpeg (`outbound/`). | `domain/`, `ports/`, `app/` |

---

## 2. Inside `app/` (The 3 Core Managers)

### `app/project/` — Project State & Persistence
* **[manager.go](file:///home/jsndz/code/projects/Kairo/server/internal/app/project/manager.go):** Room receptionist. Creates projects, lazy-loads `project.db` into memory, updates `index.db`, and evicts idle rooms.
* **[service.go](file:///home/jsndz/code/projects/Kairo/server/internal/app/project/service.go):** Single-room lifecycle (`Open`, `Close`, `Get`, `Metadata`, `GetOpsSince`).
* **[hydration.go](file:///home/jsndz/code/projects/Kairo/server/internal/app/project/hydration.go):** Snapshot loading/saving and delta log replay on startup.
* **[commit.go](file:///home/jsndz/code/projects/Kairo/server/internal/app/project/commit.go):** Validates edits, appends to SQLite, and reduces timeline state.
* **[author_history.go](file:///home/jsndz/code/projects/Kairo/server/internal/app/project/author_history.go):** Per-user scoped undo/redo stacks (`CommitAuthor`, `UndoAuthor`, `RedoAuthor`) with ownership checks.
* **[assets.go](file:///home/jsndz/code/projects/Kairo/server/internal/app/project/assets.go):** Media asset registration and MinIO presigned upload lifecycle.

### `app/collaboration/` — Multi-User Coordination
* **[session.go](file:///home/jsndz/code/projects/Kairo/server/internal/app/collaboration/session.go):** Room membership (max 2 peers), 15s disconnect grace timers, and WebSocket message routing.
* **[ownership.go](file:///home/jsndz/code/projects/Kairo/server/internal/app/collaboration/ownership.go):** In-memory clip ownership locks, `PRESERVED` flags, `IDLE` detection (60s), and split inheritance.
* **[consensus.go](file:///home/jsndz/code/projects/Kairo/server/internal/app/collaboration/consensus.go):** Two-party voting (2/2 quorum) for structural edits (`add-track`, `delete-track`, `reset`).

### `app/export/` — Background Video Rendering
* **[service.go](file:///home/jsndz/code/projects/Kairo/server/internal/app/export/service.go):** Bounded background job queue that freezes a project revision and dispatches FFmpeg rendering.

---

## 3. Data Flow (Example: Editing a Clip)

```mermaid
flowchart LR
    Browser["Browser (Alice)"] -->|"1. WS: op_submit"| WS["adapters/inbound/ws<br/>(room.go)"]
    WS -->|"2. HandleMessage"| Collab["app/collaboration<br/>(session.go + ownership.go)"]
    Collab -->|"3. CommitAuthor()"| Proj["app/project<br/>(author_history.go + commit.go)"]
    Proj -->|"4. Validate & apply"| Dom["domain/timeline<br/>(operations.go + validate.go)"]
    Dom -->|"5. Valid state"| Proj
    Proj -->|"6. Append row"| DB[("adapters/outbound/storage/sqlite<br/>(project.db)")]
    Collab -->|"7. op_ack (Alice) +<br/>op_broadcast (Bob)"| WS
    WS -->|"8. Sync UI"| Both["Both Browsers"]
```

1. **`adapters/inbound/ws`** receives JSON from the browser and hands it to `app/collaboration`.
2. **`app/collaboration`** checks clip ownership (`ownership.go`) and forwards the edit to `app/project`.
3. **`app/project`** validates and computes the next timeline using **`domain/timeline`**.
4. **`app/project`** persists the operation to **`adapters/outbound/storage/sqlite`** and records the inverse edit for scoped `Ctrl+Z`.
5. **`app/collaboration`** sends `op_ack` to the author and `op_broadcast` to the peer.

---

## 4. Quick File Map ("Where do I look for...?")

| Task | Look Here |
| :--- | :--- |
| Add a new timeline operation (e.g. fade, crop) | `domain/timeline/operations.go` & `domain/timeline/inverse.go` |
| Change ownership, idle, or handshake rules | `app/collaboration/ownership.go` & `app/collaboration/session.go` |
| Change scoped undo/redo behavior | `app/project/author_history.go` |
| Add or modify REST API endpoints | `adapters/inbound/http/` (`api.go`, `projects.go`, `export.go`) |
| Change SQLite schema or queries | `adapters/outbound/storage/sqlite/` (`project_db.go`, `index_db.go`) |
| Change FFmpeg export pipeline | `adapters/outbound/ffmpeg/` (`builder.go`, `runner.go`) |
