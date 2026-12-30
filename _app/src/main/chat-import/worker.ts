import { parentPort, workerData } from "node:worker_threads";
import { runImportJob } from "../import-chats";

parentPort!.postMessage(await runImportJob(workerData));
