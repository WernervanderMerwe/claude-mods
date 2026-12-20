import { defineConfig } from 'vitest/config'

// Band tests import 'claude-code/testing' and run under `claude plugin test`, not vitest.
export default defineConfig({ test: { exclude: ['**/node_modules/**', '**/*.test.tsx'] } })
