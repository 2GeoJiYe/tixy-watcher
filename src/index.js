import { usdtPoll } from "./usdt-poller.js";

await usdtPoll();

setInterval(async () => {
    await usdtPoll();
}, 10_000);
