import * as dotenv from 'dotenv';
import axios from 'axios';
import { TronWeb } from 'tronweb';

dotenv.config({ path: `.env.${process.env.NODE_ENV || 'local'}` });

const TRONGRID_API = process.env.TRONGRID_API;
const COMPANY_WALLET = process.env.COMPANY_WALLET;
const API_KEY = process.env.API_KEY;
const SPRING_WEBHOOK_URL = process.env.SPRING_WEBHOOK_URL;

// COMPANY_WALLET(Base58)을 hex로 변환해서 비교용으로 사용
const COMPANY_WALLET_HEX = TronWeb.address.toHex(COMPANY_WALLET).toLowerCase();

let lastPollTime = Date.now() - 7 * 24 * 60 * 60 * 1000;

async function fetchIncomingTrxTransactions() {
    const now = Date.now();

    const params = {
        only_to: true,
        only_confirmed: true,
        order_by: 'block_timestamp,desc',
        min_timestamp: String(lastPollTime),
        max_timestamp: String(now),
    };

    const res = await axios.get(
        `${TRONGRID_API}/v1/accounts/${COMPANY_WALLET}/transactions`,
        { params, headers: { 'TRON-PRO-API-KEY': API_KEY } }
    );

    lastPollTime = now;

    const txList = (res.data.data ?? []).filter(tx => {
        const contract = tx.raw_data?.contract?.[0];
        if (!contract) return false;
        if (contract.type !== 'TransferContract') return false;

        const toAddress = contract.parameter?.value?.to_address?.toLowerCase();
        if (toAddress !== COMPANY_WALLET_HEX) return false;

        const contractRet = tx.ret?.[0]?.contractRet;
        if (contractRet && contractRet !== 'SUCCESS') return false;

        return true;
    });

    return txList;
}

async function getTrxKrwPrice() {
    const res = await axios.get('https://api.upbit.com/v1/ticker', {
        params: { markets: 'KRW-TRX' }
    });
    return res.data[0].trade_price;
}

async function sendWebhook(tx, trxKrwPrice) {
    const contract = tx.raw_data.contract[0];
    const value = contract.parameter.value;

    const trxAmount = value.amount / 1_000_000;
    const krwAmount = Math.round(trxAmount * trxKrwPrice);

    // hex -> Base58 변환
    const fromAddress = TronWeb.address.fromHex(value.owner_address);
    const toAddress = TronWeb.address.fromHex(value.to_address);

    try {
        await axios.post(SPRING_WEBHOOK_URL, {
            transactionId: tx.txID,
            blockTimestamp: tx.block_timestamp,
            from: fromAddress,
            to: toAddress,
            type: 'TRX',
            value: Number(trxAmount),
            amount: krwAmount,
        }, {
            headers: {
                'Content-Type': 'application/json',
                'X-Watcher-Signature': process.env.WEBHOOK_SECRET
            }
        });

        console.log(`웹훅 요청 성공: ${tx.txID} | TRX: ${trxAmount} | ${krwAmount.toLocaleString()}원`);
    } catch (err) {
        console.error(`웹훅 요청 실패: ${tx.txID}`, err.message);
    }
}

export async function trxPoll() {
    try {
        const [txList, trxKrwPrice] = await Promise.all([
            fetchIncomingTrxTransactions(),
            getTrxKrwPrice()
        ]);

        if (txList.length === 0) return;

        for (const tx of txList) {
            await sendWebhook(tx, trxKrwPrice);
        }

    } catch (err) {
        console.error('TRX Poll error:', err.message);
    }
}