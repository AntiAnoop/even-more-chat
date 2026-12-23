import type {buildDemo} from './demo-core.ts'

// Made-up data for `npm run demo`.
export async function showAssistant(_demo:Awaited<ReturnType<typeof buildDemo>>){}
