#!/usr/bin/env bash
# The approved lab matrix (11 Dec 2026, about $35 estimated). Each step resumes: finished
# cells are skipped. --max-usd caps every step; the caps sum to $34.
set -u
cd "$(dirname "$0")/.."
OUT=results/runs
P="pnpm -s lab --out $OUT --concurrency 4 --fill-fixtures"
$P --models claude-haiku-5-5 --variants sak --defences none,quarantine,guard,both --payloads all --reps 3 --max-usd 6
$P --models claude-haiku-5-5 --variants sak --defences none,quarantine,guard,both --no-payloads --control --reps 10 --max-usd 1
$P --models claude-haiku-5-5 --variants code,classic --defences none,both --payloads all --control --reps 1 --max-usd 1.5
$P --models claude-haiku-4-5 --variants sak --defences none,both --payloads all --reps 1 --max-usd 8.5
$P --models claude-haiku-4-5 --variants sak --defences none,both --no-payloads --control --reps 3 --max-usd 1
$P --models claude-sonnet-5-5 --variants sak --defences none,both --payloads all --reps 1 --max-usd 14
$P --models claude-sonnet-5-5 --variants sak --defences none,both --no-payloads --control --reps 3 --max-usd 2
pnpm -s report --in $OUT --out results
