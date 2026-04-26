import * as dotenv from 'dotenv';
import axios from 'axios';

dotenv.config({ path: `.env.${process.env.NODE_ENV || 'local'}` });

const TRONGRID_API = process.env.TRONGRID_API;
const COMPANY_WALLET = process.env.COMPANY_WALLET;
const API_KEY = process.env.API_KEY;
const SPRING_WEBHOOK_URL = process.env.SPRING_WEBHOOK_URL;

// 실행시점으로 1시간 전까지 들어온 데이터 검증
let lastPollTime = Date.now() - 7 * 24 * 60 * 60 * 1000;

// 토큰에서 실시간으로 쌓인 블록이 있는지 확인
async function fetchIncomingTransactions() {
    const now = Date.now();

    const params = {
        only_to: true,
        only_confirmed: true,
        order_by: 'block_timestamp,desc',
        min_timestamp: String(lastPollTime),
        max_timestamp: String(now),
    };

    const res = await axios.get(
        `${TRONGRID_API}/v1/accounts/${COMPANY_WALLET}/transactions/trc20`,
        { params, headers: { 'TRON-PRO-API-KEY': API_KEY } }
    );

    lastPollTime = now;

    console.log(JSON.stringify(res.data, null, 2));
    return res.data;
}

async function getUsdtKrwPrice() {
    const res = await axios.get('https://api.upbit.com/v1/ticker', {
        params: { markets: 'KRW-USDT' }
    });
    return res.data[0].trade_price;
}

async function sendWebhook(tx, usdtKrwPrice) {
    const usdtAmount = tx.value / 1_000_000;
    const krwAmount = Math.round(usdtAmount * usdtKrwPrice);

    try {
        await axios.post(SPRING_WEBHOOK_URL, {
            transactionId: tx.transaction_id,
            blockTimestamp: tx.block_timestamp,
            from: tx.from,
            to: tx.to,
            type: tx.token_info?.symbol,
            value: Number(usdtAmount),
            amount: 110000,
        }, {
            headers: {
                'Content-Type': 'application/json',
                'X-Watcher-Signature': process.env.WEBHOOK_SECRET
            }
        });

        console.log(`웹훅 요청 성공: ${tx.transaction_id} | USDT: ${usdtAmount} | ${krwAmount.toLocaleString()}원`);
    } catch (err) {
        console.error(`웹훅 요청 실패: ${tx.transaction_id}`, err.message);
    }
}

export async function usdtPoll() {
    try {
        const [data, usdtKrwPrice] = await Promise.all([
            fetchIncomingTransactions(),
            getUsdtKrwPrice()
        ]);

        const txList = data.data ?? [];
        if (txList.length === 0) return;

        for (const tx of txList) {
            await sendWebhook(tx, usdtKrwPrice);
        }

    } catch (err) {
        console.error('Poll error:', err.message);
    }
}