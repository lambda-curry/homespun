// Every task the app knows. One file each; add it here.

import type { Task } from '#/server/tasks/define.ts'
import notify from './notify.ts'

export const TASKS: readonly Task[] = [notify]
