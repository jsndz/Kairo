# Standardized Kairo Benchmark & Load Testing Report

> **Active Run / Feature**: `dynamic ownership`  
> **Timestamp**: `2026-11-28T18:54:30Z`  
> **Standard Server Profile**: `2 vCPUs`, `1024 MB memory limit`, `GOMAXPROCS=2`, `linux/amd64`  

## 📊 Benchmark History & Incremental Feature Progression

| # | Timestamp | Run / Feature Name | Append Latency | Replay (1k) | WS Latency (p50) | Export Jobs/s | k6 Req/s | Stress & Race | Snapshot Link |
| :-: | :--- | :--- | :--- | :--- | :--- | :--- | :--- | :-: | :--- |
| 1 | `2026-11-25 17:34 UTC` | `baseline_jsonl` | 4.47 ms (7 allocs) | 4.61 ms | 4.34 ms | 16.9/s | 115.0/s | PASS | [baseline_jsonl](results/standardized_report.md) |
| 2 | `2026-11-26 12:05 UTC` | `jsonl` | 5.44 µs (8 allocs) | 3.89 ms | 0.16 ms | 2409.8/s | 1094.2/s | PASS | [jsonl](history/2026-11-26_173601_jsonl.md) |
| 3 | `2026-11-26 12:15 UTC` | `NAME=frontend_export_benchmarked` | 21.05 µs (7 allocs) | 3.94 ms | 0.30 ms | 825.1/s | 0.0/s | PASS | [name_frontend_export_benchmarked](history/2026-11-26_174535_name_frontend_export_benchmarked.md) |
| 4 | `2026-11-26 14:32 UTC` | `NAME=sqlite_storage_migration` | 17.12 µs (17 allocs) | 38.05 µs | 0.33 ms | 470.7/s | 0.0/s | PASS | [name_sqlite_storage_migration](history/2026-11-26_200249_name_sqlite_storage_migration.md) |
| 5 | `2026-11-28 18:10 UTC` | `stage3_ownership_redo` | 17.43 µs (17 allocs) | 36.52 µs | 0.29 ms | 465.6/s | 0.0/s | PASS | [stage3_ownership_redo](history/2026-11-28_234124_stage3_ownership_redo.md) |
| 6 | `2026-11-28 18:14 UTC` | `stage3_ownership_redo` | 17.32 µs (17 allocs) | 37.31 µs | 0.30 ms | 524.8/s | 1069.2/s | PASS | [stage3_ownership_redo](history/2026-11-28_234512_stage3_ownership_redo.md) |
| 7 | `2026-11-28 18:47 UTC` | `stage3_ownership_redo` | 17.14 µs (17 allocs) | 36.16 µs | 0.34 ms | 528.4/s | 1118.5/s | PASS | [stage3_ownership_redo](history/2026-11-29_001803_stage3_ownership_redo.md) |
| 8 | `2026-11-28 18:54 UTC` | **`dynamic ownership`** *(current)* | 15.53 µs (17 allocs) | 33.19 µs | 0.29 ms | 465.3/s | 1128.1/s | PASS | [dynamic_ownership](history/2026-11-29_002515_dynamic_ownership.md) |

---

## 1. Storage WAL & Timeline Microbenchmarks (`dynamic ownership`)

| Component Benchmark | Latency | Memory Allocation | Heap Allocs | Notes |
| :--- | :--- | :--- | :--- | :--- |
| `BenchmarkStorage_AppendSequential` | 5.79 µs | 608 B/op | 8 allocs/op | Deterministic heap allocation |
| `BenchmarkStorage_CommitAuthor` | 22.42 µs | 5202 B/op | 67 allocs/op | Deterministic heap allocation |
| `BenchmarkStorage_ReplayHydration/100_ops` | 233.09 µs | 208353 B/op | 1736 allocs/op | Deterministic heap allocation |
| `BenchmarkStorage_ReplayHydration/500_ops` | 1.14 ms | 1093421 B/op | 8545 allocs/op | Deterministic heap allocation |
| `BenchmarkStorage_ReplayHydration/1000_ops` | 2.32 ms | 2158685 B/op | 17054 allocs/op | Deterministic heap allocation |
| `BenchmarkStorage_ReplayHydration/5000_ops` | 13.26 ms | 10914386 B/op | 85125 allocs/op | Deterministic heap allocation |
| `BenchmarkSQLite_AppendSequential` | 15.53 µs | 599 B/op | 17 allocs/op | Deterministic heap allocation |
| `BenchmarkSQLite_SnapshotHydration/100_ops` | 33.46 µs | 4073 B/op | 112 allocs/op | Deterministic heap allocation |
| `BenchmarkSQLite_SnapshotHydration/500_ops` | 33.30 µs | 4105 B/op | 115 allocs/op | Deterministic heap allocation |
| `BenchmarkSQLite_SnapshotHydration/1000_ops` | 33.19 µs | 4105 B/op | 115 allocs/op | Deterministic heap allocation |
| `BenchmarkSQLite_SnapshotHydration/5000_ops` | 33.59 µs | 4104 B/op | 115 allocs/op | Deterministic heap allocation |
| `BenchmarkOwnership_Contention` | 1.16 µs | 934 B/op | 6 allocs/op | Deterministic heap allocation |

## 2. Concurrency Stress & Crash Recovery

| Stress Scenario | Verification Goal | Status |
| :--- | :--- | :--- |
| `TestStress_ConcurrentConflictRace` | Hostile concurrency & data race detection | **PASS** ((0.01s)) |
| `TestStress_SQLiteLogDurability` | Hostile concurrency & data race detection | **PASS** ((0.01s)) |
| `TestStress_OwnershipLockStorm` | Hostile concurrency & data race detection | **PASS** ((0.07s)) |
| `TestStress_ExportQueueSaturation` | Hostile concurrency & data race detection | **PASS** ((0.01s)) |

## 3. Real-Time Collaboration (WebSockets)

- **Actual Throughput**: `199.8 ops/sec`
- **Success Rate**: `100.0%`
- **Transit Latency**: p50 = `0.29 ms`, p95 = `0.42 ms`, p99 = `0.52 ms`
- **Resource Usage**: Server CPU = `7.2%`, Memory RSS = `37.5 MB`

## 4. Backend Export Subsystem

- **Job Throughput**: `465.3 jobs/sec`
- **Submit Latency**: p50 = `0.79 ms`, p95 = `16.28 ms`
- **Status Polling Latency**: p50 = `0.17 ms`

## 5. Frontend Engine Math

| Frontend Operation | Throughput & Latency |
| :--- | :--- |
| `Clip Composition Ordering (1,000 clips)` | 7,317.6 ops/sec (136,657.1 ns/op) |
| `Zoom & Tick Step Calculation` | 55,004,108.8 ops/sec (    18.2 ns/op) |
| `Ruler Tick Array Generation (1.8k frames)` | 939,351.2 ops/sec ( 1,064.6 ns/op) |
| `Drag Target & Transform Math` | 66,602,905.5 ops/sec (      15 ns/op) |
| `Export Store Preflight & Settings Dispatch` | 265,725.3 ops/sec ( 3,763.3 ns/op) |
| `Export Letterbox & Aspect Ratio Math` | 38,623,728.4 ops/sec (    25.9 ns/op) |
| `Client Export Frame Compositing Loop` | 15,748,767.3 frames/sec (    0.06 µs/frame) |

## 6. External Grafana k6 REST & WebSocket Stress

| Scenario | Throughput | Latency p95 | Failure Rate | Status |
| :--- | :--- | :--- | :--- | :--- |
| `k6 REST API Stress` | 1128.1 req/s | 6.39 ms | 0.0% | **PASS** |
| `k6 WebSocket Stress` | 3.8 req/s | 8.45 ms | 0.0% | **PASS** |
| `k6 Video Export Stress` | 597.7 req/s | 8.85 ms | 0.0% | **PASS** |
