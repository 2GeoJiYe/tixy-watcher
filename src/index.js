import { usdtPoll } from "./usdt-poller.js";
import {trxPoll} from "./tron-poller.js";

await usdtPoll();
await trxPoll();

setInterval(async () => {
    await usdtPoll();
    await trxPoll();
}, 10_000);
