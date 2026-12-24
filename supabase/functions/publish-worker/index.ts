import { mockPlatform } from '../_shared/mock.ts'
import { PlatformError } from '../_shared/platform.ts'
import { serveWorker } from '../_shared/serve.ts'
import { runWorker } from '../_shared/worker.ts'

serveWorker(db => runWorker(db, job => {
  if (job.is_test) return mockPlatform(db)
  throw new PlatformError('permanent', 'Publishing to real accounts arrives in Phase 3.')
}))
