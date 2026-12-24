import { runReplies } from '../_shared/comments.ts'
import { mockComments } from '../_shared/mock.ts'
import { PlatformError } from '../_shared/platform.ts'
import { serveWorker } from '../_shared/serve.ts'

serveWorker(db => runReplies(db, account => {
  if (account.is_test) return mockComments(db)
  throw new PlatformError('permanent', 'Comments on real accounts arrive in Phase 3.')
}))
