import React, { useState, useEffect } from 'react';
import { 
  CreditCard, CheckCircle2, QrCode, ShieldCheck, 
  Clock, Lock, Printer, Check, X, RefreshCw, FileText,
  Shield, LogIn, Send, Download, Banknote, Search, AlertCircle
} from 'lucide-react';
import { payMaintenanceApi, fetchAdminUnitsSummaryApi, approveReceiptApi } from '../services/api';

export default function MaintenancePayment({ currentBill, payments, onCompletePayment, user, onOpenLogin, theme }) {
  const [showPaymentModal, setShowPaymentModal] = useState(false);
  const [selectedMethod, setSelectedMethod] = useState('UPI'); // ONLY 'UPI' or 'CASH'
  const [processing, setProcessing] = useState(false);
  const [paymentSuccess, setPaymentSuccess] = useState(false);
  const [selectedReceipt, setSelectedReceipt] = useState(null);
  const [errorMsg, setErrorMsg] = useState('');

  // 1. UPI Payment State
  const [vpaName, setVpaName] = useState(user ? user.name : 'Resident');
  const [upiId, setUpiId] = useState('resident@upi');
  const [upiTxnId, setUpiTxnId] = useState('');

  // 2. Cash Payment State
  const [cashDepositor, setCashDepositor] = useState(user ? user.name : 'Resident');
  const [cashPhone, setCashPhone] = useState(user ? (user.phone || '+91 98290 00000') : '+91 98290 00000');
  const [cashNotes, setCashNotes] = useState('Paid in cash at Society Management Office Desk');

  // Admin Data State
  const [adminUnits, setAdminUnits] = useState([]);
  const [adminLoading, setAdminLoading] = useState(false);
  const [adminSearch, setAdminSearch] = useState('');
  const [adminApprovingId, setAdminApprovingId] = useState(null);
  const [adminSuccessMsg, setAdminSuccessMsg] = useState('');

  // Sync state if user changes
  useEffect(() => {
    if (user) {
      setVpaName(user.name);
      setCashDepositor(user.name);
      if (user.phone) setCashPhone(user.phone);
    }
  }, [user]);

  // Load Admin Units summary if user is Admin
  useEffect(() => {
    if (user && user.role === 'Admin') {
      loadAdminUnits();
    }
  }, [user]);

  const loadAdminUnits = async () => {
    try {
      setAdminLoading(true);
      const res = await fetchAdminUnitsSummaryApi();
      if (res && res.units) {
        setAdminUnits(res.units);
      }
    } catch (err) {
      console.error('Failed to load admin units:', err);
    } finally {
      setAdminLoading(false);
    }
  };

  const isBillPaid = currentBill.status === 'PAID';

  const getEffectiveBreakdown = (bill) => {
    if (!bill || !bill.breakdown) return [];
    let list = Array.isArray(bill.breakdown) ? [...bill.breakdown] : [];
    const itemsSum = list.reduce((acc, curr) => acc + (curr.amount || 0), 0);
    const diff = (bill.totalAmount || 0) - itemsSum;
    const hasFineItem = list.some(i => 
      i.item.toLowerCase().includes('late') || 
      i.item.toLowerCase().includes('penalty') || 
      i.item.toLowerCase().includes('fine')
    );
    if (diff > 0 && !hasFineItem) {
      list.push({
        item: 'Late Payment Penalty (Overdue Fee)',
        amount: bill.fineAmount || diff
      });
    }
    return list;
  };

  const effectiveBreakdown = getEffectiveBreakdown(currentBill);

  const handleStartPayment = () => {
    if (!user) {
      onOpenLogin();
      return;
    }
    setErrorMsg('');
    setUpiTxnId('');
    setShowPaymentModal(true);
  };

  const handleProcessPayment = async (e) => {
    e.preventDefault();
    setErrorMsg('');
    setProcessing(true);

    try {
      let methodDetails = '';
      let txnIdPrefix = 'TXN-';

      if (selectedMethod === 'UPI') {
        if (!upiTxnId.trim()) {
          throw new Error('Please enter your 12-digit UPI UTR / Transaction Reference ID.');
        }
        methodDetails = `UPI Payment (${vpaName} - Ref: ${upiTxnId.trim()})`;
        txnIdPrefix = 'UPI-';
      } else if (selectedMethod === 'CASH') {
        if (!cashDepositor.trim()) {
          throw new Error('Please enter the name of the resident depositing cash.');
        }
        methodDetails = `Cash Payment (Office Desk - Depositor: ${cashDepositor.trim()}${cashNotes ? ', ' + cashNotes.trim() : ''})`;
        txnIdPrefix = 'CSH-';
      }

      const txnRecord = {
        id: txnIdPrefix + Math.floor(10000 + Math.random() * 90000),
        month: currentBill.month,
        amount: currentBill.totalAmount,
        breakdown: effectiveBreakdown,
        date: new Date().toISOString().split('T')[0],
        status: 'PAID',
        method: methodDetails,
        receiptNo: 'REC-2026-' + Math.floor(10000 + Math.random() * 90000),
        receipt_status: 'PENDING_APPROVAL',
        unit: user ? user.unit : currentBill.unit
      };

      // Call Backend REST API
      if (user && user.id) {
        await payMaintenanceApi(user.id, selectedMethod, txnRecord);
      }

      setProcessing(false);
      setPaymentSuccess(true);

      // Update Parent App State
      onCompletePayment(txnRecord);

      // If Admin is testing, reload admin units
      if (user && user.role === 'Admin') {
        loadAdminUnits();
      }
    } catch (err) {
      setProcessing(false);
      setErrorMsg(err.message || 'Payment processing failed.');
    }
  };

  const handleCloseModal = () => {
    setShowPaymentModal(false);
    setPaymentSuccess(false);
    setErrorMsg('');
  };

  const handlePrintReceipt = () => {
    window.print();
  };

  // Admin: Approve Receipt for a resident
  const handleAdminApproveReceipt = async (unitRow) => {
    try {
      setAdminApprovingId(unitRow.user_id);
      setAdminSuccessMsg('');
      await approveReceiptApi({
        userId: unitRow.user_id,
        billId: unitRow.bill_id,
        txnId: unitRow.latest_txn_id
      });

      setAdminSuccessMsg(`Receipt approved for ${unitRow.resident_name} (${unitRow.unit})! Resident can now view and download it.`);
      setTimeout(() => setAdminSuccessMsg(''), 6000);

      // Refresh admin table
      await loadAdminUnits();
    } catch (err) {
      alert('Failed to approve receipt: ' + err.message);
    } finally {
      setAdminApprovingId(null);
    }
  };

  // Admin: Download Excel Sheet
  const handleDownloadExcel = () => {
    const configuredApiUrl = import.meta.env.VITE_API_URL || (import.meta.env.DEV ? 'http://localhost:5000' : '');
    const exportUrl = `${configuredApiUrl.replace(/\/$/, '')}/api/admin/maintenance-export`;

    const link = document.createElement('a');
    link.href = exportUrl;
    link.setAttribute('download', `Grand_Horizon_Maintenance_${new Date().toISOString().slice(0, 10)}.csv`);
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
  };

  // Filtered admin units
  const filteredAdminUnits = adminUnits.filter(u => 
    u.resident_name?.toLowerCase().includes(adminSearch.toLowerCase()) ||
    u.unit?.toLowerCase().includes(adminSearch.toLowerCase()) ||
    u.status?.toLowerCase().includes(adminSearch.toLowerCase())
  );

  // If Not logged in, show Preview mode
  if (!user) {
    return (
      <section id="maintenance" className="py-20 bg-slate-50 text-slate-800 relative border-t border-slate-200">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
          <div className="text-center max-w-3xl mx-auto space-y-4 mb-16">
            <div className={`inline-flex items-center space-x-2 px-3 py-1 rounded-full ${theme.badgeBg} border ${theme.badgeBorder} ${theme.badgeText} text-xs font-semibold uppercase tracking-wider`}>
              <CreditCard className={`w-4 h-4 ${theme.iconColor}`} />
              <span>Digital Billing Desk</span>
            </div>
            <h2 className="text-3xl sm:text-4xl font-extrabold text-slate-900 tracking-tight">
              Society Maintenance & Dues Management
            </h2>
            <p className="text-slate-600 text-sm">
              Easy maintenance payments via UPI QR Code and Cash with admin-approved downloadable receipts.
            </p>
          </div>

          <div className="max-w-md mx-auto bg-white border border-slate-200 rounded-2xl p-8 text-center space-y-5 shadow-sm">
            <div className={`w-14 h-14 rounded-2xl ${theme.badgeBg} ${theme.badgeText} flex items-center justify-center mx-auto`}>
              <LogIn className="w-7 h-7" />
            </div>
            <div>
              <h3 className="text-lg font-bold text-slate-900">Resident Portal Authentication</h3>
              <p className="text-xs text-slate-500 mt-1">
                Please sign in with your flat credentials to view monthly dues, pay via UPI or Cash, and download official receipts.
              </p>
            </div>
            <button
              onClick={onOpenLogin}
              className={`w-full py-3 rounded-xl ${theme.buttonBg} text-white font-bold text-sm shadow-md transition-all hover:opacity-90`}
            >
              Sign In to Maintenance Desk
            </button>
          </div>
        </div>
      </section>
    );
  }

  // IF LOGGED IN -> FULL INTERACTIVE PAYMENT PORTAL
  return (
    <section id="maintenance" className="py-20 bg-white text-slate-800 relative border-t border-slate-200">
      
      {/* Printable CSS Media Styles (Forces EXACTLY 1 Page & Centered Layout in PDF/Print) */}
      <style>{`
        @media print {
          html, body {
            height: 100vh !important;
            max-height: 100vh !important;
            overflow: hidden !important;
            margin: 0 !important;
            padding: 0 !important;
            background: #ffffff !important;
          }
          
          body * {
            visibility: hidden !important;
          }
          
          #printable-receipt, #printable-receipt * {
            visibility: visible !important;
          }
          
          #printable-receipt {
            position: fixed !important;
            left: 50% !important;
            top: 50% !important;
            transform: translate(-50%, -50%) !important;
            width: 90% !important;
            max-width: 580px !important;
            margin: 0 !important;
            padding: 32px !important;
            border: 1px solid #cbd5e1 !important;
            border-radius: 16px !important;
            background: #ffffff !important;
            color: #0f172a !important;
            box-shadow: none !important;
          }

          .no-print {
            display: none !important;
            visibility: hidden !important;
          }

          @page {
            size: portrait;
            margin: 0;
          }
        }
      `}</style>

      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 space-y-16">
        
        {/* Section Header */}
        <div className="text-center max-w-3xl mx-auto space-y-4">
          <div className={`inline-flex items-center space-x-2 px-3 py-1 rounded-full ${theme.badgeBg} border ${theme.badgeBorder} ${theme.badgeText} text-xs font-semibold uppercase tracking-wider`}>
            <CreditCard className={`w-4 h-4 ${theme.iconColor}`} />
            <span>Digital Payment Desk</span>
          </div>
          <h2 className="text-3xl sm:text-4xl font-extrabold text-slate-900 tracking-tight">
            Society Maintenance & Dues Management
          </h2>
          <p className="text-slate-600 text-sm">
            Pay maintenance via <strong>UPI</strong> or <strong>Cash</strong>. Official society receipts become downloadable once approved by the administrator.
          </p>
        </div>

        {/* Resident Active Dues & Transaction History */}
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-start">
          
          {/* Left Column: Current Active Dues Card */}
          <div className="lg:col-span-7">
            <div className="bg-slate-50 border border-slate-200 rounded-2xl p-6 sm:p-8 shadow-sm space-y-6 relative overflow-hidden">
              
              <div className="flex flex-wrap items-center justify-between gap-4 border-b border-slate-200 pb-6">
                <div>
                  <span className="text-xs font-bold uppercase tracking-wider text-slate-500">
                    Current Statement
                  </span>
                  <h3 className="text-2xl font-extrabold text-slate-900 mt-0.5">
                    {currentBill.month}
                  </h3>
                  <div className="text-xs text-slate-600 mt-1 flex items-center gap-2">
                    <span>Unit: <strong className="text-slate-900">{user ? user.unit : currentBill.unit}</strong></span>
                    <span>•</span>
                    <span>Due Date: <strong className="text-amber-700 font-bold">{currentBill.dueDate}</strong></span>
                  </div>
                </div>

                <div className="flex items-center space-x-2">
                  {isBillPaid ? (
                    <span className={`inline-flex items-center space-x-1.5 px-4 py-1.5 rounded-full ${theme.badgeBg} ${theme.badgeText} border ${theme.badgeBorder} text-xs font-bold`}>
                      <CheckCircle2 className={`w-4 h-4 ${theme.iconColor}`} />
                      <span>PAID & CLEARED</span>
                    </span>
                  ) : (currentBill.status === 'DELAYED' || currentBill.fineAmount > 0) ? (
                    <span className="inline-flex items-center space-x-1.5 px-4 py-1.5 rounded-full bg-red-100 text-red-800 border border-red-300 text-xs font-bold shadow-sm">
                      <Clock className="w-4 h-4 text-red-600" />
                      <span>PAYMENT OVERDUE ({currentBill.delayDays || 16} DAYS LATE)</span>
                    </span>
                  ) : (
                    <span className="inline-flex items-center space-x-1.5 px-4 py-1.5 rounded-full bg-amber-100 text-amber-800 border border-amber-300 text-xs font-bold">
                      <Clock className="w-4 h-4 text-amber-600" />
                      <span>PAYMENT PENDING</span>
                    </span>
                  )}
                </div>
              </div>

              {/* Charge Itemization */}
              <div className="space-y-3">
                <div className="flex justify-between items-center">
                  <h4 className="text-xs font-bold text-slate-500 uppercase tracking-wider">
                    Itemized Charge Breakdown
                  </h4>
                  {(currentBill.status === 'DELAYED' || currentBill.fineAmount > 0 || effectiveBreakdown.some(i => i.item.toLowerCase().includes('late') || i.item.toLowerCase().includes('fine'))) && (
                    <span className="text-[10px] text-red-700 font-extrabold bg-red-100 border border-red-300 px-2 py-0.5 rounded-full">
                      Includes ₹{currentBill.fineAmount || 350} Late Penalty
                    </span>
                  )}
                </div>
                
                <div className="space-y-2 text-sm">
                  {effectiveBreakdown.map((item, idx) => {
                    const isFine = item.item.toLowerCase().includes('late') || item.item.toLowerCase().includes('fine') || item.item.toLowerCase().includes('penalty');
                    return (
                      <div 
                        key={idx} 
                        className={`flex justify-between items-center py-2 px-2.5 rounded-lg transition-colors ${
                          isFine 
                            ? 'bg-red-50 border border-red-200 shadow-sm' 
                            : 'border-b border-slate-200/70'
                        }`}
                      >
                        <span className={isFine ? 'font-extrabold text-red-700 flex items-center gap-1.5' : 'text-slate-700'}>
                          {isFine && <Clock className="w-4 h-4 text-red-600 shrink-0" />}
                          {item.item}
                        </span>
                        <span className={`font-semibold ${isFine ? 'font-black text-red-700 text-base' : 'text-slate-900'}`}>
                          ₹{item.amount.toLocaleString()}
                        </span>
                      </div>
                    );
                  })}
                </div>
              </div>

              {/* Total Dues Calculation */}
              <div className="bg-white border border-slate-200 rounded-xl p-5 flex items-center justify-between shadow-sm">
                <div>
                  <span className="text-xs text-slate-500 block font-medium">Total Amount Payable</span>
                  <span className="text-3xl font-black text-slate-900 tracking-tight">
                    ₹{currentBill.totalAmount.toLocaleString()}
                  </span>
                </div>

                {!isBillPaid ? (
                  <button
                    onClick={handleStartPayment}
                    className={`flex items-center space-x-2 px-6 py-3.5 rounded-xl bg-gradient-to-r ${theme.gradientBtn} text-white font-extrabold text-sm shadow-md transition-all transform hover:scale-105`}
                  >
                    <CreditCard className="w-5 h-5" />
                    <span>Pay ₹{currentBill.totalAmount} Now</span>
                  </button>
                ) : (
                  <button
                    disabled
                    className="flex items-center space-x-2 px-5 py-3.5 rounded-xl bg-green-50 text-green-700 text-xs font-extrabold border border-green-200 cursor-not-allowed"
                  >
                    <CheckCircle2 className="w-4 h-4 text-green-600" />
                    <span>Payment Completed</span>
                  </button>
                )}
              </div>

              {/* Payment Methods Info */}
              <div className="pt-2 flex items-center justify-center space-x-6 text-xs text-slate-500 font-medium">
                <div className="flex items-center space-x-1.5">
                  <QrCode className={`w-4 h-4 ${theme.iconColor}`} />
                  <span>Instant UPI QR Code</span>
                </div>
                <div className="flex items-center space-x-1.5">
                  <Banknote className={`w-4 h-4 ${theme.iconColor}`} />
                  <span>Office Cash Desk</span>
                </div>
                <div className="flex items-center space-x-1.5">
                  <ShieldCheck className={`w-4 h-4 ${theme.iconColor}`} />
                  <span>Admin Approved Receipts</span>
                </div>
              </div>

            </div>
          </div>

          {/* Right Column: Transaction History Log with Conditional Receipt Download */}
          <div className="lg:col-span-5 space-y-6">
            <div className="bg-slate-50 border border-slate-200 rounded-2xl p-6 sm:p-8 shadow-sm">
              
              <div className="flex items-center justify-between border-b border-slate-200 pb-4 mb-6">
                <div>
                  <h3 className="text-lg font-bold text-slate-900 flex items-center gap-2">
                    <FileText className={`w-5 h-5 ${theme.iconColor}`} />
                    Payment History & Receipts
                  </h3>
                  <p className="text-[11px] text-slate-500 mt-0.5">Receipts unlock after admin approval</p>
                </div>
                <span className="text-xs text-slate-500 font-medium">{payments.length} Records</span>
              </div>

              {payments.length === 0 ? (
                <div className="text-center py-8 text-slate-400 text-xs">
                  No payment history recorded yet.
                </div>
              ) : (
                <div className="space-y-3">
                  {payments.map((txn) => {
                    const isApproved = txn.receipt_status === 'APPROVED';

                    return (
                      <div
                        key={txn.id}
                        className="bg-white border border-slate-200 rounded-xl p-4 hover:border-slate-300 transition-all flex items-center justify-between shadow-sm"
                      >
                        <div className="space-y-1">
                          <div className="text-sm font-bold text-slate-900 flex items-center gap-2">
                            <span>{txn.month}</span>
                            <span className={`px-2 py-0.5 text-[10px] font-extrabold ${theme.badgeBg} ${theme.badgeText} rounded border ${theme.badgeBorder}`}>
                              {txn.status}
                            </span>
                          </div>
                          <div className="text-xs text-slate-500">
                            {txn.date} • {txn.method}
                          </div>
                          <div className="text-xs font-mono text-slate-400">{txn.id}</div>
                        </div>

                        <div className="text-right space-y-2">
                          <div className="text-base font-extrabold text-slate-900">
                            ₹{txn.amount.toLocaleString()}
                          </div>

                          {/* Conditional Receipt Action based on Admin Approval */}
                          {isApproved ? (
                            <button
                              onClick={() => setSelectedReceipt(txn)}
                              className={`inline-flex items-center space-x-1 text-xs ${theme.highlightText} font-bold hover:underline bg-emerald-50 text-emerald-800 border border-emerald-200 px-2.5 py-1 rounded-lg transition-colors`}
                            >
                              <Printer className="w-3.5 h-3.5 text-emerald-600" />
                              <span>Download Receipt</span>
                            </button>
                          ) : (
                            <div className="inline-flex flex-col items-end">
                              <span className="inline-flex items-center gap-1 text-[10px] font-bold text-amber-700 bg-amber-50 border border-amber-200 px-2 py-0.5 rounded-md">
                                <Clock className="w-3 h-3 text-amber-600" />
                                Receipt Pending Approval
                              </span>
                              <span className="text-[10px] text-slate-400 mt-0.5">Awaiting Admin Sign-off</span>
                            </div>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}

            </div>
          </div>

        </div>

        {/* ========================================================================= */}
        {/* ADMIN EXCLUSIVE SECTION: Maintenance Master Sheet & Excel Export */}
        {/* ========================================================================= */}
        {user && user.role === 'Admin' && (
          <div className="border border-slate-200 bg-slate-50 rounded-2xl p-6 sm:p-8 space-y-6 shadow-sm">
            <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4 border-b border-slate-200 pb-6">
              <div>
                <div className="inline-flex items-center space-x-1.5 px-2.5 py-0.5 rounded-full bg-indigo-100 text-indigo-800 text-xs font-bold uppercase tracking-wider mb-2">
                  <Shield className="w-3.5 h-3.5 text-indigo-700" />
                  <span>Admin Control Desk</span>
                </div>
                <h3 className="text-2xl font-black text-slate-900 tracking-tight">
                  Resident Maintenance Records & Receipt Approvals
                </h3>
                <p className="text-xs text-slate-600 mt-1">
                  View and audit all resident maintenance payments, approve pending receipts, and export complete records to Excel.
                </p>
              </div>

              <div className="flex items-center gap-3 shrink-0">
                <button
                  onClick={handleDownloadExcel}
                  className="inline-flex items-center space-x-2 px-4 py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white font-bold text-xs shadow-md transition-all"
                  title="Download CSV / Excel spreadsheet with all payment records"
                >
                  <Download className="w-4 h-4" />
                  <span>Export Excel Sheet</span>
                </button>
                <button
                  onClick={loadAdminUnits}
                  disabled={adminLoading}
                  className="p-2.5 bg-white border border-slate-300 rounded-xl hover:bg-slate-100 text-slate-700 transition-colors"
                  title="Refresh Table"
                >
                  <RefreshCw className={`w-4 h-4 ${adminLoading ? 'animate-spin' : ''}`} />
                </button>
              </div>
            </div>

            {adminSuccessMsg && (
              <div className="p-3 bg-emerald-50 border border-emerald-200 rounded-xl text-xs text-emerald-800 font-bold flex items-center gap-2">
                <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
                <span>{adminSuccessMsg}</span>
              </div>
            )}

            {/* Filter / Search Bar */}
            <div className="flex items-center justify-between gap-4">
              <div className="relative flex-1 max-w-sm">
                <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  placeholder="Filter by Resident Name, Flat (Unit), or Status..."
                  value={adminSearch}
                  onChange={(e) => setAdminSearch(e.target.value)}
                  className="w-full pl-9 pr-4 py-2 bg-white border border-slate-300 rounded-xl text-xs text-slate-900 focus:outline-none focus:border-indigo-500 font-medium"
                />
              </div>
              <span className="text-xs text-slate-500 font-semibold">
                Showing {filteredAdminUnits.length} of {adminUnits.length} Flats
              </span>
            </div>

            {/* Admin Table of All Flats */}
            <div className="overflow-x-auto rounded-xl border border-slate-200 bg-white shadow-xs">
              <table className="w-full text-left text-xs">
                <thead className="bg-slate-100 text-slate-700 font-extrabold uppercase tracking-wider text-[11px] border-b border-slate-200">
                  <tr>
                    <th className="py-3 px-4">Resident Name</th>
                    <th className="py-3 px-4">Flat Number</th>
                    <th className="py-3 px-4">Month & Due</th>
                    <th className="py-3 px-4 text-right">Amount (₹)</th>
                    <th className="py-3 px-4">Payment Status</th>
                    <th className="py-3 px-4">Date & Method</th>
                    <th className="py-3 px-4 text-center">Receipt Approval</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200 font-medium text-slate-800">
                  {filteredAdminUnits.length === 0 ? (
                    <tr>
                      <td colSpan={7} className="py-8 text-center text-slate-400">
                        {adminLoading ? 'Loading records...' : 'No resident records found.'}
                      </td>
                    </tr>
                  ) : (
                    filteredAdminUnits.map((row) => {
                      const isPaid = row.status === 'PAID';
                      const isReceiptApproved = row.receipt_status === 'APPROVED';

                      return (
                        <tr key={row.user_id} className="hover:bg-slate-50 transition-colors">
                          <td className="py-3 px-4">
                            <span className="font-bold text-slate-900 block">{row.resident_name}</span>
                            <span className="text-[11px] text-slate-500">{row.phone}</span>
                          </td>
                          <td className="py-3 px-4 font-mono font-bold text-slate-800">
                            {row.unit}
                          </td>
                          <td className="py-3 px-4">
                            <span className="block font-semibold">{row.month || 'September 2026'}</span>
                            <span className="text-[10px] text-slate-500">Due: {row.due_date || '2026-09-10'}</span>
                          </td>
                          <td className="py-3 px-4 text-right font-black text-slate-900">
                            ₹{row.total_amount?.toLocaleString()}
                          </td>
                          <td className="py-3 px-4">
                            {isPaid ? (
                              <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[10px] font-extrabold bg-emerald-100 text-emerald-800 border border-emerald-300">
                                <CheckCircle2 className="w-3 h-3 text-emerald-600" /> PAID
                              </span>
                            ) : row.status === 'DELAYED' ? (
                              <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[10px] font-extrabold bg-red-100 text-red-800 border border-red-300">
                                <Clock className="w-3 h-3 text-red-600" /> DELAYED
                              </span>
                            ) : (
                              <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[10px] font-extrabold bg-amber-100 text-amber-800 border border-amber-300">
                                <Clock className="w-3 h-3 text-amber-600" /> PENDING
                              </span>
                            )}
                          </td>
                          <td className="py-3 px-4 text-slate-600 text-[11px]">
                            {isPaid ? (
                              <>
                                <span className="block font-bold text-slate-800">{row.paid_at}</span>
                                <span className="text-[10px] text-slate-500 truncate max-w-[140px] block" title={row.method}>
                                  {row.method}
                                </span>
                              </>
                            ) : (
                              <span className="text-slate-400 italic">Not paid</span>
                            )}
                          </td>
                          <td className="py-3 px-4 text-center">
                            {isPaid ? (
                              isReceiptApproved ? (
                                <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-[11px] font-extrabold text-emerald-700 bg-emerald-50 border border-emerald-200">
                                  <Check className="w-3.5 h-3.5 text-emerald-600" /> Receipt Approved
                                </span>
                              ) : (
                                <button
                                  onClick={() => handleAdminApproveReceipt(row)}
                                  disabled={adminApprovingId === row.user_id}
                                  className="inline-flex items-center space-x-1 px-3 py-1 bg-emerald-600 hover:bg-emerald-700 text-white rounded-lg text-xs font-bold shadow-sm transition-all disabled:opacity-50"
                                >
                                  {adminApprovingId === row.user_id ? (
                                    <>
                                      <RefreshCw className="w-3 h-3 animate-spin" />
                                      <span>Approving...</span>
                                    </>
                                  ) : (
                                    <>
                                      <Check className="w-3 h-3" />
                                      <span>Approve Receipt</span>
                                    </>
                                  )}
                                </button>
                              )
                            ) : (
                              <span className="text-slate-400 text-[11px]">—</span>
                            )}
                          </td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>
          </div>
        )}

      </div>

      {/* Interactive Payment Transfer Modal (ONLY UPI & CASH) */}
      {showPaymentModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/60 backdrop-blur-sm animate-fade-in no-print">
          <div className="bg-white border border-slate-200 rounded-2xl w-full max-w-lg p-6 sm:p-8 shadow-2xl relative space-y-6 max-h-[95vh] overflow-y-auto">
            
            <div className="flex items-center justify-between border-b border-slate-100 pb-4">
              <div className="flex items-center space-x-3">
                <div className={`w-10 h-10 rounded-xl ${theme.badgeBg} ${theme.badgeText} flex items-center justify-center font-bold`}>
                  <CreditCard className="w-5 h-5" />
                </div>
                <div>
                  <h3 className="text-lg font-bold text-slate-900">Grand Horizon Payment Transfer</h3>
                  <p className="text-xs text-slate-500">Settling dues for {currentBill.month}</p>
                </div>
              </div>
              <button
                onClick={handleCloseModal}
                className="p-1 text-slate-400 hover:text-slate-800 hover:bg-slate-100 rounded-lg"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {errorMsg && (
              <div className="p-3 bg-red-50 border border-red-200 rounded-xl text-xs text-red-700 font-semibold flex items-center gap-2">
                <AlertCircle className="w-4 h-4 shrink-0" />
                <span>{errorMsg}</span>
              </div>
            )}

            {!paymentSuccess ? (
              <form onSubmit={handleProcessPayment} className="space-y-5">
                
                {/* Payment Method Tabs: ONLY UPI & CASH */}
                <div className="grid grid-cols-2 gap-2 bg-slate-100 p-1.5 rounded-xl border border-slate-200 text-xs font-semibold">
                  <button
                    type="button"
                    onClick={() => setSelectedMethod('UPI')}
                    className={`py-2.5 px-3 rounded-lg transition-all text-xs font-extrabold flex items-center justify-center space-x-2 ${
                      selectedMethod === 'UPI'
                        ? 'bg-slate-900 text-white shadow-sm'
                        : 'text-slate-700 hover:bg-slate-200'
                    }`}
                  >
                    <QrCode className="w-4 h-4" />
                    <span>UPI Transfer (QR / VPA)</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => setSelectedMethod('CASH')}
                    className={`py-2.5 px-3 rounded-lg transition-all text-xs font-extrabold flex items-center justify-center space-x-2 ${
                      selectedMethod === 'CASH'
                        ? 'bg-emerald-700 text-white shadow-sm'
                        : 'text-slate-700 hover:bg-slate-200'
                    }`}
                  >
                    <Banknote className="w-4 h-4" />
                    <span>Cash Payment (Office)</span>
                  </button>
                </div>

                {/* 1. UPI TRANSFER VIEW & INPUTS */}
                {selectedMethod === 'UPI' && (
                  <div className="space-y-4">
                    <div className="bg-slate-50 p-4 border border-slate-200 rounded-2xl text-center shadow-xs">
                      <img 
                        src="/Qr.webp" 
                        alt="BHIM UPI QR Code - Grand Horizon" 
                        className="w-44 h-44 mx-auto rounded-xl bg-white shadow-sm p-1.5 border border-slate-200 object-contain"
                      />
                      <span className="text-[11px] text-slate-700 font-extrabold tracking-wider uppercase block mt-2.5">
                        Scan with GPay / PhonePe / Paytm / BHIM
                      </span>
                      <span className="text-[10px] text-slate-500 font-mono font-semibold block mt-0.5">
                        UPI ID: grandhorizon@upi
                      </span>
                    </div>

                    <div className="space-y-3 text-xs">
                      <div>
                        <label className="block font-bold text-slate-700 mb-1">Payer Name / VPA Holder *</label>
                        <input
                          type="text"
                          required
                          placeholder="Your Name"
                          value={vpaName}
                          onChange={(e) => setVpaName(e.target.value)}
                          className="w-full px-3.5 py-2.5 bg-slate-50 border border-slate-300 rounded-xl text-slate-900 focus:outline-none focus:border-slate-800 font-medium"
                        />
                      </div>

                      <div>
                        <label className="block font-bold text-slate-700 mb-1">Your UPI VPA / Phone Number *</label>
                        <input
                          type="text"
                          required
                          placeholder="resident@upi or 9829012345@paytm"
                          value={upiId}
                          onChange={(e) => setUpiId(e.target.value)}
                          className="w-full px-3.5 py-2.5 bg-slate-50 border border-slate-300 rounded-xl text-slate-900 focus:outline-none focus:border-slate-800 font-medium"
                        />
                      </div>

                      <div>
                        <label className="block font-bold text-slate-700 mb-1">UPI Transaction ID / 12-Digit UTR *</label>
                        <input
                          type="text"
                          required
                          placeholder="e.g. 423901928312"
                          value={upiTxnId}
                          onChange={(e) => setUpiTxnId(e.target.value)}
                          className="w-full px-3.5 py-2.5 bg-white border border-indigo-300 rounded-xl text-slate-900 focus:outline-none focus:border-indigo-600 font-mono font-bold"
                        />
                        <span className="text-[10px] text-slate-500 mt-1 block">
                          Enter the UTR / Ref Number from your GPay, PhonePe, or Paytm confirmation screen.
                        </span>
                      </div>
                    </div>
                  </div>
                )}

                {/* 2. CASH PAYMENT VIEW & INPUTS */}
                {selectedMethod === 'CASH' && (
                  <div className="space-y-4 bg-emerald-50/50 p-4 border border-emerald-200 rounded-2xl">
                    <div className="flex items-center space-x-2 border-b border-emerald-200 pb-3">
                      <Banknote className="w-5 h-5 text-emerald-800" />
                      <div>
                        <span className="font-extrabold text-emerald-950 text-sm block">Cash Handover at Society Desk</span>
                        <span className="text-[10px] text-emerald-700">Maintenance Office, Block A Ground Floor</span>
                      </div>
                    </div>

                    <div className="space-y-3 text-xs">
                      <div>
                        <label className="block text-slate-700 font-bold mb-1">Resident / Depositor Name *</label>
                        <input
                          type="text"
                          required
                          placeholder="Resident Name"
                          value={cashDepositor}
                          onChange={(e) => setCashDepositor(e.target.value)}
                          className="w-full px-3.5 py-2.5 bg-white border border-emerald-300 rounded-xl text-slate-900 font-semibold focus:outline-none"
                        />
                      </div>

                      <div>
                        <label className="block text-slate-700 font-bold mb-1">Contact Mobile Number *</label>
                        <input
                          type="text"
                          required
                          placeholder="+91 98290 00000"
                          value={cashPhone}
                          onChange={(e) => setCashPhone(e.target.value)}
                          className="w-full px-3.5 py-2.5 bg-white border border-emerald-300 rounded-xl text-slate-900 font-semibold focus:outline-none"
                        />
                      </div>

                      <div>
                        <label className="block text-slate-700 font-bold mb-1">Cash Handover Memo / Remarks</label>
                        <textarea
                          rows={2}
                          placeholder="e.g. Handed to manager Mr. Verma at office counter"
                          value={cashNotes}
                          onChange={(e) => setCashNotes(e.target.value)}
                          className="w-full px-3.5 py-2 bg-white border border-emerald-300 rounded-xl text-slate-900 focus:outline-none resize-none font-medium"
                        />
                      </div>
                    </div>
                  </div>
                )}

                {/* Amount Summary */}
                <div className="bg-slate-50 p-4 rounded-xl border border-slate-200 flex items-center justify-between text-sm">
                  <span className="text-slate-600 font-medium">Maintenance Dues Total:</span>
                  <span className={`text-xl font-extrabold ${theme.highlightText}`}>₹{currentBill.totalAmount}</span>
                </div>

                {/* Submit Payment Transfer */}
                <button
                  type="submit"
                  disabled={processing}
                  className={`w-full flex items-center justify-center space-x-2 py-3.5 rounded-xl ${
                    selectedMethod === 'CASH'
                      ? 'bg-emerald-700 hover:bg-emerald-800 text-white'
                      : 'bg-slate-900 hover:bg-slate-800 text-white'
                  } font-extrabold text-sm shadow-md transition-all disabled:opacity-50`}
                >
                  {processing ? (
                    <>
                      <RefreshCw className="w-5 h-5 animate-spin" />
                      <span>Recording Payment of ₹{currentBill.totalAmount}...</span>
                    </>
                  ) : (
                    <>
                      <Send className="w-4 h-4" />
                      <span>Record {selectedMethod === 'UPI' ? 'UPI' : 'Cash'} Payment of ₹{currentBill.totalAmount}</span>
                    </>
                  )}
                </button>

              </form>
            ) : (
              /* Success Screen */
              <div className="text-center py-6 space-y-5 animate-fade-in">
                <div className={`w-16 h-16 rounded-full ${theme.badgeBg} ${theme.badgeText} flex items-center justify-center mx-auto border ${theme.badgeBorder}`}>
                  <Check className="w-10 h-10" />
                </div>

                <div>
                  <h4 className="text-2xl font-extrabold text-slate-900">Payment Submitted Successfully!</h4>
                  <p className="text-sm text-slate-600 mt-2 max-w-sm mx-auto">
                    Your {selectedMethod === 'UPI' ? 'UPI' : 'Cash'} payment for {currentBill.month} has been recorded.
                  </p>
                  <div className="mt-3 inline-block px-3 py-1.5 rounded-xl bg-amber-50 border border-amber-200 text-amber-800 text-xs font-bold">
                    Official receipt will be available for download once approved by the administrator.
                  </div>
                </div>

                <div className="bg-slate-50 p-4 border border-slate-200 rounded-xl text-xs space-y-1.5 text-slate-700 text-left">
                  <div className="flex justify-between">
                    <span className="text-slate-500">Receipt Status:</span>
                    <span className="font-bold text-amber-700">PENDING ADMIN APPROVAL</span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-slate-500">Amount Paid:</span>
                    <span className="font-bold text-slate-900">₹{currentBill.totalAmount}</span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-slate-500">Payment Mode:</span>
                    <span className="font-bold text-slate-900">{selectedMethod === 'UPI' ? 'UPI Transfer' : 'Cash'}</span>
                  </div>
                </div>

                <button
                  onClick={handleCloseModal}
                  className={`w-full py-3 rounded-xl ${theme.buttonBg} text-white font-bold text-sm`}
                >
                  Done
                </button>
              </div>
            )}

          </div>
        </div>
      )}

      {/* Printable Single-Page Receipt Modal (ONLY Accessible after Admin Approval) */}
      {selectedReceipt && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/60 backdrop-blur-sm animate-fade-in">
          <div 
            id="printable-receipt"
            className="bg-white text-slate-900 rounded-2xl w-full max-w-lg p-8 shadow-2xl space-y-6 relative border border-slate-200"
          >
            
            <button
              onClick={() => setSelectedReceipt(null)}
              className="absolute right-4 top-4 p-1.5 text-slate-400 hover:text-slate-900 rounded-lg no-print"
            >
              <X className="w-5 h-5" />
            </button>

            {/* Receipt Header */}
            <div className="text-center border-b border-slate-200 pb-4 space-y-1">
              <h3 className="text-xl font-bold text-slate-900">GRAND HORIZON CO-OP HOUSING SOCIETY</h3>
              <p className="text-xs text-slate-500">Plot 45-A, Ajmer Road, Vaishali Nagar, Jaipur, Rajasthan - 302021</p>
              <div className="flex items-center justify-center gap-2 mt-2">
                <span className={`inline-block px-2.5 py-0.5 text-[10px] font-extrabold ${theme.badgeBg} ${theme.badgeText} rounded border ${theme.badgeBorder}`}>
                  RECEIPT NO: {selectedReceipt.receiptNo}
                </span>
                <span className="inline-block px-2.5 py-0.5 text-[10px] font-extrabold bg-emerald-100 text-emerald-800 rounded border border-emerald-300">
                  ✓ APPROVED BY ADMIN
                </span>
              </div>
            </div>

            {/* Meta Table */}
            <div className="grid grid-cols-2 gap-4 text-xs">
              <div>
                <span className="text-slate-400 block font-medium">Resident Unit:</span>
                <span className="font-bold text-slate-800">{selectedReceipt.unit}</span>
              </div>
              <div>
                <span className="text-slate-400 block font-medium">Billing Period:</span>
                <span className="font-bold text-slate-800">{selectedReceipt.month}</span>
              </div>
              <div>
                <span className="text-slate-400 block font-medium">Payment Date:</span>
                <span className="font-bold text-slate-800">{selectedReceipt.date}</span>
              </div>
              <div>
                <span className="text-slate-400 block font-medium">Transfer Mode / Details:</span>
                <span className="font-bold text-slate-800">{selectedReceipt.method}</span>
              </div>
            </div>

            {/* Itemized Table */}
            <div className="border border-slate-200 rounded-xl overflow-hidden text-xs">
              <div className="bg-slate-100 px-4 py-2 font-bold text-slate-700 flex justify-between">
                <span>Charge Particulars</span>
                <span>Amount (₹)</span>
              </div>
              <div className="p-4 space-y-2">
                {(selectedReceipt.breakdown && Array.isArray(selectedReceipt.breakdown) ? selectedReceipt.breakdown : effectiveBreakdown).map((item, idx) => {
                  const isFine = item.item.toLowerCase().includes('late') || item.item.toLowerCase().includes('fine') || item.item.toLowerCase().includes('penalty');
                  return (
                    <div key={idx} className={`flex justify-between ${isFine ? 'font-bold text-red-600' : 'text-slate-700'}`}>
                      <span>{item.item}</span>
                      <span>₹{item.amount.toLocaleString()}</span>
                    </div>
                  );
                })}
                <div className="pt-2 border-t border-slate-200 flex justify-between font-bold text-sm text-slate-900">
                  <span>TOTAL PAID & CLEARED</span>
                  <span>₹{selectedReceipt.amount.toLocaleString()}</span>
                </div>
              </div>
            </div>

            {/* Footer stamp */}
            <div className="flex items-center justify-between text-xs text-slate-400 pt-2 border-t border-slate-100">
              <span>Computer Generated Jaipur Receipt</span>
              <span className="text-emerald-700 font-bold flex items-center gap-1">
                <CheckCircle2 className="w-4 h-4 text-emerald-600" /> Authorized Admin Signature
              </span>
            </div>

            {/* Print Action Button */}
            <button
              onClick={handlePrintReceipt}
              className="w-full py-2.5 rounded-xl bg-slate-900 hover:bg-slate-800 text-white font-bold text-xs flex items-center justify-center space-x-2 no-print"
            >
              <Printer className="w-4 h-4" />
              <span>Print / Download Single-Page PDF Receipt</span>
            </button>

          </div>
        </div>
      )}

    </section>
  );
}
