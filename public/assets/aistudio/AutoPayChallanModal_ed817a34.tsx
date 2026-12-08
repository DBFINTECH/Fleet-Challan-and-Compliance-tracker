import React, { useState } from 'react';

export interface ChallanItem {
  challanNo: string;
  vehicleNo: string;
  chassisLast5?: string;
  engineLast5?: string;
  fineAmount: number;
  payableAmount: number;
  billerId?: string;
}

interface AutoPayChallanModalProps {
  challan: ChallanItem;
  walletBalanceInr?: number;
  autoPayLimitInr?: number;
  apiBaseUrl?: string;
  onClose: () => void;
  onPaidSuccess?: (payload: {
    challanNo: string;
    orderId?: string;
    bbpsRefId?: string;
    receiptUrl?: string;
    receiptLocalPath?: string;
  }) => void;
}

export const AutoPayChallanModal: React.FC<AutoPayChallanModalProps> = ({
  challan,
  walletBalanceInr = 0,
  autoPayLimitInr = 1000,
  apiBaseUrl = '',
  onClose,
  onPaidSuccess,
}) => {
  const [step, setStep] = useState<1 | 2 | 3>(1);
  const [loading, setLoading] = useState(false);
  const [statusMessage, setStatusMessage] = useState<string>('');
  const [errorMessage, setErrorMessage] = useState<string>('');
  const [orderId, setOrderId] = useState<string>('');
  const [bbpsRefId, setBbpsRefId] = useState<string>('');
  const [receiptUrl, setReceiptUrl] = useState<string>('');
  const [receiptLocalPath, setReceiptLocalPath] = useState<string>('');
  const [approvedByManager, setApprovedByManager] = useState<boolean>(false);

  const needsApproval = challan.payableAmount > autoPayLimitInr && !approvedByManager;

  const handleCopy = (val: string) => {
    if (!val) return;
    navigator.clipboard?.writeText(val).catch(() => {});
  };

  const handleInstantPay = async (overrideApproval = false) => {
    setLoading(true);
    setErrorMessage('');
    setStatusMessage('Validating bill and debiting BBPS wallet...');
    setStep(2);

    try {
      const res = await fetch(`${apiBaseUrl}/api/challans/auto-pay`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          challanNo: challan.challanNo,
          vehicleNo: challan.vehicleNo,
          amount: challan.payableAmount,
          billerId: challan.billerId,
          approvedByManager: overrideApproval || approvedByManager,
        }),
      });

      const data = await res.json();
      if (data.orderId) setOrderId(data.orderId);

      if (data.status === 'APPROVAL_REQUIRED') {
        setStep(1);
        setErrorMessage(data.message || `Amount exceeds ₹${autoPayLimitInr} auto-pay limit.`);
      } else if (data.status === 'SUCCESS') {
        setBbpsRefId(data.bbpsRefId || '');
        setReceiptUrl(data.receiptUrl || '');
        setReceiptLocalPath(data.receiptLocalPath || '');
        setStep(3);
        setStatusMessage('Challan paid via BBPS wallet and receipt recorded.');
        onPaidSuccess?.({
          challanNo: challan.challanNo,
          orderId: data.orderId,
          bbpsRefId: data.bbpsRefId,
          receiptUrl: data.receiptUrl,
          receiptLocalPath: data.receiptLocalPath,
        });
      } else if (data.status === 'PENDING') {
        setStatusMessage('Settlement is PENDING with biller. Click Auto-Verify Now to re-check.');
      } else {
        setStep(1);
        setErrorMessage(data.reason || data.message || 'Unable to process payment via BBPS.');
      }
    } catch (err: any) {
      setStep(1);
      setErrorMessage(err?.message || 'Network error while triggering auto-pay.');
    } finally {
      setLoading(false);
    }
  };

  const handleAutoVerify = async () => {
    if (!orderId) return;
    setLoading(true);
    setErrorMessage('');
    setStatusMessage(`Verifying order ${orderId}...`);

    try {
      const res = await fetch(`${apiBaseUrl}/api/challans/status/${encodeURIComponent(orderId)}`);
      const data = await res.json();

      if (data.status === 'SUCCESS') {
        setBbpsRefId(data.bbpsRefId || bbpsRefId);
        setReceiptUrl(data.receiptUrl || receiptUrl);
        setStep(3);
        setStatusMessage('Verified: Challan payment completed.');
        onPaidSuccess?.({
          challanNo: challan.challanNo,
          orderId,
          bbpsRefId: data.bbpsRefId || bbpsRefId,
          receiptUrl: data.receiptUrl || receiptUrl,
        });
      } else if (data.status === 'PENDING') {
        setStatusMessage('Still PENDING at biller/gateway. Try again shortly.');
      } else {
        setErrorMessage(data.reason || 'Payment did not succeed.');
      }
    } catch (err: any) {
      setErrorMessage(err?.message || 'Failed to verify status.');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div style={{ padding: 20, background: '#0f172a', color: '#f8fafc', borderRadius: 12, maxWidth: 680 }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 14 }}>
        <div>
          <h3 style={{ margin: 0 }}>Auto-Pay Challan — {challan.challanNo}</h3>
          <small style={{ color: '#94a3b8' }}>
            Fine: ₹{challan.fineAmount} · Payable: ₹{challan.payableAmount} · {challan.vehicleNo}
          </small>
        </div>
        <button onClick={onClose} style={{ cursor: 'pointer' }}>✕</button>
      </div>

      {/* Step Indicator */}
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: 8, marginBottom: 16 }}>
        <div style={{ padding: 8, borderRadius: 6, background: step === 1 ? '#1d4ed8' : '#1e293b' }}>
          1. Policy & BBPS Fetch
        </div>
        <div style={{ padding: 8, borderRadius: 6, background: step === 2 ? '#1d4ed8' : '#1e293b' }}>
          2. Wallet Pay & Verify
        </div>
        <div style={{ padding: 8, borderRadius: 6, background: step === 3 ? '#15803d' : '#1e293b' }}>
          3. Saved & Receipt Ready
        </div>
      </div>

      {/* BBPS Wallet & Auto-Pay Rule Box */}
      <div style={{ padding: 12, borderRadius: 8, background: '#1e293b', marginBottom: 14 }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: 6 }}>
          <span>BBPS Wallet Balance: <strong>₹{walletBalanceInr.toLocaleString('en-IN')}</strong></span>
          <span>Auto-Approve Limit: <strong>≤ ₹{autoPayLimitInr.toLocaleString('en-IN')}</strong></span>
        </div>
        <div style={{ display: 'flex', gap: 12, flexWrap: 'wrap', fontSize: 13, color: '#cbd5e1' }}>
          <span>
            Challan: <strong>{challan.challanNo}</strong>{' '}
            <button type="button" onClick={() => handleCopy(challan.challanNo)}>Copy</button>
          </span>
          <span>
            Vehicle: <strong>{challan.vehicleNo}</strong>{' '}
            <button type="button" onClick={() => handleCopy(challan.vehicleNo)}>Copy</button>
          </span>
          {challan.chassisLast5 && <span>Chassis (-5): <strong>{challan.chassisLast5}</strong></span>}
          {challan.engineLast5 && <span>Engine (-5): <strong>{challan.engineLast5}</strong></span>}
        </div>
      </div>

      {needsApproval && (
        <div style={{ padding: 10, borderRadius: 8, background: '#451a03', color: '#fde68a', marginBottom: 12 }}>
          Payable amount (₹{challan.payableAmount}) is above your ₹{autoPayLimitInr} auto-pay rule.
          <label style={{ display: 'block', marginTop: 6, cursor: 'pointer' }}>
            <input
              type="checkbox"
              checked={approvedByManager}
              onChange={(e) => setApprovedByManager(e.target.checked)}
            />{' '}
            Approve this challan payment manually
          </label>
        </div>
      )}

      {errorMessage && (
        <div style={{ padding: 10, borderRadius: 8, background: '#450a0a', color: '#fecaca', marginBottom: 12 }}>
          {errorMessage}
        </div>
      )}

      {statusMessage && (
        <div style={{ padding: 10, borderRadius: 8, background: '#0f172a', border: '1px solid #334155', marginBottom: 12 }}>
          {statusMessage}
          {orderId && <div style={{ fontSize: 12, color: '#94a3b8', marginTop: 4 }}>Order ID: {orderId}</div>}
          {bbpsRefId && <div style={{ fontSize: 12, color: '#86efac', marginTop: 2 }}>BBPS Ref ID: {bbpsRefId}</div>}
          {receiptLocalPath && <div style={{ fontSize: 12, color: '#93c5fd', marginTop: 2 }}>Saved PDF: {receiptLocalPath}</div>}
        </div>
      )}

      <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}>
        <button
          type="button"
          disabled={loading || needsApproval}
          onClick={() => handleInstantPay(false)}
          style={{
            padding: '10px 16px',
            borderRadius: 8,
            border: 'none',
            background: loading || needsApproval ? '#475569' : '#2563eb',
            color: '#fff',
            fontWeight: 600,
            cursor: loading || needsApproval ? 'not-allowed' : 'pointer',
          }}
        >
          {loading ? 'Processing...' : `Pay ₹${challan.payableAmount} Instantly via BBPS Wallet`}
        </button>

        <button
          type="button"
          disabled={loading || !orderId}
          onClick={handleAutoVerify}
          style={{
            padding: '10px 14px',
            borderRadius: 8,
            border: '1px solid #475569',
            background: '#1e293b',
            color: '#f8fafc',
            cursor: loading || !orderId ? 'not-allowed' : 'pointer',
          }}
        >
          Auto-Verify Now
        </button>

        {receiptUrl && (
          <a
            href={receiptUrl}
            target="_blank"
            rel="noreferrer"
            style={{
              padding: '10px 14px',
              borderRadius: 8,
              background: '#15803d',
              color: '#fff',
              textDecoration: 'none',
              fontWeight: 600,
            }}
          >
            Download Receipt
          </a>
        )}
      </div>
    </div>
  );
};
