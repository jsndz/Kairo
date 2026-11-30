# Standardized Kairo Benchmark & Load Testing Report

> **Active Run / Feature**: `parallel_export`  
> **Timestamp**: `2026-11-28T20:40:50Z`  
> **Standard Server Profile**: `2 vCPUs`, `1024 MB memory limit`, `GOMAXPROCS=2`, `linux/amd64`  

## 📊 Benchmark History & Incremental Feature Progression

| # | Timestamp | Run / Feature Name | Append Latency | Replay (1k) | WS Latency (p50) | Export Jobs/s | k6 Req/s | Stress & Race | Snapshot Link |
| :-: | :--- | :--- | :--- | :--- | :--- | :--- | :--- | :-: | :--- |
| 1 | `2026-11-25 17:34 UTC` | `baseline_jsonl` | 4.47 ms (7 allocs) | 4.61 ms | 4.34 ms | 16.9/s | 115.0/s | PASS | [baseline_jsonl](results/standardized_report.md) |
| 2 | `2026-11-26 12:05 UTC` | `jsonl` | 5.44 µs (8 allocs) | 3.89 ms | 0.16 ms | 2409.8/s | 1094.2/s | PASS | [jsonl](history/2026-11-26_173601_jsonl.md) |
| 3 | `2026-11-26 12:15 UTC` | `NAME=frontend_export_benchmarked` | 21.05 µs (7 allocs) | 3.94 ms | 0.30 ms | 825.1/s | 0.0/s | PASS | [name_frontend_export_benchmarked](history/2026-11-26_174535_name_frontend_export_benchmarked.md) |
| 4 | `2026-11-26 14:32 UTC` | `NAME=sqlite_storage_migration` | 17.12 µs (17 allocs) | 38.05 µs | 0.33 ms | 470.7/s | 0.0/s | PASS | [name_sqlite_storage_migration](history/2026-11-26_200249_name_sqlite_storage_migration.md) |
| 5 | `2026-11-28 18:54 UTC` | `dynamic ownership` | 15.53 µs (17 allocs) | 33.19 µs | 0.29 ms | 465.3/s | 1128.1/s | PASS | [dynamic_ownership](history/2026-11-29_002515_dynamic_ownership.md) |
| 6 | `2026-11-28 20:40 UTC` | **`parallel_export`** *(current)* | 16.56 µs (17 allocs) | 33.12 µs | 0.25 ms | 501.0/s | 0.0/s | PASS | [parallel_export](history/2026-11-29_021118_parallel_export.md) |

---

## 1. Storage WAL & Timeline Microbenchmarks (`parallel_export`)

| Component Benchmark | Latency | Memory Allocation | Heap Allocs | Notes |
| :--- | :--- | :--- | :--- | :--- |
| `BenchmarkStorage_AppendSequential` | 21.47 µs | 608 B/op | 7 allocs/op | Deterministic heap allocation |
| `BenchmarkStorage_CommitAuthor` | 22.64 µs | 5223 B/op | 67 allocs/op | Deterministic heap allocation |
| `BenchmarkStorage_ReplayHydration/100_ops` | 282.92 µs | 208370 B/op | 1736 allocs/op | Deterministic heap allocation |
| `BenchmarkStorage_ReplayHydration/500_ops` | 1.21 ms | 1093349 B/op | 8545 allocs/op | Deterministic heap allocation |
| `BenchmarkStorage_ReplayHydration/1000_ops` | 2.42 ms | 2158692 B/op | 17054 allocs/op | Deterministic heap allocation |
| `BenchmarkStorage_ReplayHydration/5000_ops` | 14.13 ms | 10915218 B/op | 85126 allocs/op | Deterministic heap allocation |
| `BenchmarkSQLite_AppendSequential` | 16.56 µs | 599 B/op | 17 allocs/op | Deterministic heap allocation |
| `BenchmarkSQLite_SnapshotHydration/100_ops` | 34.88 µs | 4074 B/op | 112 allocs/op | Deterministic heap allocation |
| `BenchmarkSQLite_SnapshotHydration/500_ops` | 36.40 µs | 4105 B/op | 115 allocs/op | Deterministic heap allocation |
| `BenchmarkSQLite_SnapshotHydration/1000_ops` | 33.12 µs | 4105 B/op | 115 allocs/op | Deterministic heap allocation |
| `BenchmarkSQLite_SnapshotHydration/5000_ops` | 33.17 µs | 4105 B/op | 115 allocs/op | Deterministic heap allocation |
| `BenchmarkOwnership_Contention` | 1.12 µs | 932 B/op | 6 allocs/op | Deterministic heap allocation |

## 2. Concurrency Stress & Crash Recovery

| Stress Scenario | Verification Goal | Status |
| :--- | :--- | :--- |
| `TestStress_ConcurrentConflictRace` | Hostile concurrency & data race detection | **PASS** ((0.01s)) |
| `TestStress_SQLiteLogDurability` | Hostile concurrency & data race detection | **PASS** ((0.01s)) |
| `TestStress_OwnershipLockStorm` | Hostile concurrency & data race detection | **PASS** ((0.08s)) |
| `TestStress_ExportQueueSaturation` | Hostile concurrency & data race detection | **PASS** ((0.02s)) |

## 3. Real-Time Collaboration (WebSockets)

- **Actual Throughput**: `199.8 ops/sec`
- **Success Rate**: `100.0%`
- **Transit Latency**: p50 = `0.25 ms`, p95 = `0.40 ms`, p99 = `0.63 ms`
- **Resource Usage**: Server CPU = `6.4%`, Memory RSS = `36.6 MB`

## 4. Backend Export Subsystem

- **Job Throughput**: `501.0 jobs/sec`
- **Submit Latency**: p50 = `1.68 ms`, p95 = `8.06 ms`
- **Status Polling Latency**: p50 = `0.13 ms`

## 5. Frontend Engine Math

| Frontend Operation | Throughput & Latency |
| :--- | :--- |
| `Clip Composition Ordering (1,000 clips)` | 7,872.8 ops/sec (127,019.7 ns/op) |
| `Zoom & Tick Step Calculation` | 60,843,497.7 ops/sec (    16.4 ns/op) |
| `Ruler Tick Array Generation (1.8k frames)` | 980,244.4 ops/sec ( 1,020.2 ns/op) |
| `Drag Target & Transform Math` | 74,778,207.8 ops/sec (    13.4 ns/op) |
| `Export Store Preflight & Settings Dispatch` | 284,659.6 ops/sec (   3,513 ns/op) |
| `Export Letterbox & Aspect Ratio Math` | 40,542,491 ops/sec (    24.7 ns/op) |
| `Client Export Frame Compositing Loop` | 17,436,376.1 frames/sec (    0.06 µs/frame) |

## 6. External Grafana k6 REST & WebSocket Stress

| Scenario | Throughput | Latency p95 | Failure Rate | Status |
| :--- | :--- | :--- | :--- | :--- |
| `k6 REST API Stress` | 0.0 req/s | 0.00 ms | 0.0% | **PASS** |
| `k6 WebSocket Stress` | 0.0 req/s | 0.00 ms | 0.0% | **PASS** |
| `k6 Video Export Stress` | 0.0 req/s | 0.00 ms | 0.0% | **PASS** |
