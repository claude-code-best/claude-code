process.env.BUN_INSPECT = 'localhost:8888/2dc3gzl5xot'
await import('./dev')

// Type-only export so tsc treats this entry script as a module
// (top-level await requires module scope under --noEmit typecheck).
export {}
