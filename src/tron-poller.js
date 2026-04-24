import * as dotenv from 'dotenv';
import axios from 'axios';

dotenv.config({ path: `.env.${process.env.NODE_ENV || 'local'}` });

const TRONGRID_API = process.env.TRONGRID_API;
const COMPANY_WALLET = process.env.COMPANY_WALLET;
const API_KEY = process.env.API_KEY;
const SPRING_WEBHOOK_URL = process.env.SPRING_WEBHOOK_URL;

// 실행시점으로 7일 전까지 들어온 데이터 검증
let lastPollTime = Date.now() - 7 * 24 * 60 * 60 * 1000;

// Base58 지갑주소를 hex(41...)로 변환 (TronGrid raw 응답은 hex 형식)
function base58ToHex(address) {
    // 간단 비교용: raw_data에는 hex(41...)로 내려오므로
    // 비교 시점에는 TronWeb 없이 문자열 비교를 위해 변환 함수가 필요함.
    // 여기서는 TronWeb 없이 간단하게 처리하기 위해 COMPANY_WALLET_HEX 환경변수도 함께 사용 권장
    return address;
}

const COMPANY_WALLET_HEX = (process.env.COMPANY_WALLET_HEX || '').toLowerCase();

// TRX 네이티브 입금 트랜잭션 조회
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

    // TransferContract(=일반 TRX 전송) 타입만 필터링
    const txList = (res.data.data ?? []).filter(tx => {
        const contract = tx.raw_data?.contract?.[0];
        if (!contract) return false;
        if (contract.type !== 'TransferContract') return false;

        // 내 지갑으로 들어온 것만
        const toAddress = contract.parameter?.value?.to_address?.toLowerCase();
        if (COMPANY_WALLET_HEX && toAddress !== COMPANY_WALLET_HEX) return false;

        // 실패 트랜잭션 제외
        const contractRet = tx.ret?.[0]?.contractRet;
        if (contractRet && contractRet !== 'SUCCESS') return false;

        return true;
    });

    console.log(JSON.stringify(txList, null, 2));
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

    // TRX는 SUN 단위 (1 TRX = 1,000,000 SUN)
    const trxAmount = value.amount / 1_000_000;
    const krwAmount = Math.round(trxAmount * trxKrwPrice);

    try {
        await axios.post(SPRING_WEBHOOK_URL, {
            transactionId: tx.txID,
            blockTimestamp: tx.block_timestamp,
            from: value.owner_address,
            to: value.to_address,
            type: 'TRX',
            value: Number(trxAmount),
            amount: krwAmount,
        }, {
            headers: {
                'Content-Type': 'application/json',
                'X-Webhook-Secret': process.env.WEBHOOK_SECRET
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