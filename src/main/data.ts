import os from 'node:os'
import path from 'node:path'

/** The AI key, settings and the search model, shared by all projects. */
export const dataFile = (name: string) =>
  path.join(process.env.RA_DATA_DIR ?? path.join(os.homedir(), '.research-assistant'), name)
