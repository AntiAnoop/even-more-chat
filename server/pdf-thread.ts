import {parentPort,workerData} from 'node:worker_threads'
import {tools} from './pdf-limit.ts'
import {pdfText} from './pdf-text.ts'

// Reads one PDF in a thread of its own, which server/pdf.ts ends when it takes too long.
// Before the reader is loaded: it takes its arrays from here.
Object.assign(globalThis,tools)
parentPort?.postMessage(await pdfText(workerData.bytes as Uint8Array,workerData.until as number))
