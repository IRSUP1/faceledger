/* Printable HTML for receipts, customer statements and reports. */
(function (root) {
  'use strict';
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

  function page(body, paper) {
    const width = paper === '58mm' ? '54mm' : paper === '80mm' ? '74mm' : '190mm';
    const fs = paper === '58mm' ? '11px' : paper === '80mm' ? '12px' : '12.5px';
    return `<!DOCTYPE html><html><head><meta charset="utf-8"><style>
      @page{margin:${paper === 'A4' ? '12mm' : '2mm'}}
      body{margin:0;font:${fs}/1.35 "Segoe UI","Nirmala UI","Noto Sans Bengali",sans-serif;color:#000}
      .w{width:${width};margin:0 auto}
      h1{font-size:1.35em;margin:0;text-align:center}
      .c{text-align:center}.r{text-align:right}.b{font-weight:700}
      table{width:100%;border-collapse:collapse}
      td,th{padding:2px 0;vertical-align:top;text-align:left}
      th{border-bottom:1px solid #000;font-size:.9em}
      .num{text-align:right;white-space:nowrap}
      hr{border:none;border-top:1px dashed #000;margin:5px 0}
      .big{font-size:1.25em;font-weight:700}
      .void{border:2px solid #000;text-align:center;font-weight:700;padding:3px;margin:4px 0}
      .grid th,.grid td{border-bottom:1px solid #ccc;padding:4px}
    </style></head><body><div class="w">${body}</div></body></html>`;
  }

  function header(shop) {
    return `<h1>${esc(shop.name || 'FaceLedger')}</h1>${shop.address ? `<div class="c">${esc(shop.address)}</div>` : ''}${shop.phone ? `<div class="c">${esc(shop.phone)}</div>` : ''}<hr>`;
  }

  /** Receipt for one sale or payment. */
  function receipt({ data, shop, paper, t, fmt, fmtDate, fmtNum, toWords }) {
    const e = data.entry;
    const no = e.id.slice(0, 8).toUpperCase();
    let body = header(shop);
    body += `<div>${esc(t('col_date'))}: ${esc(fmtDate(e.created_at))}</div><div>#${no}${data.staff ? ' · ' + esc(data.staff) : ''}</div>`;
    if (data.customer) body += `<div class="b">${esc(data.customer.name)}${data.customer.phone ? ' · ' + esc(data.customer.phone) : ''}</div>`;
    if (data.voided) body += `<div class="void">${esc(t('voided')).toUpperCase()}</div>`;
    body += '<hr>';
    if (e.type === 'sale') {
      body += `<table><tr><th>${esc(t('item'))}</th><th class="num">${esc(t('qty'))}</th><th class="num">${esc(t('total'))}</th></tr>`;
      for (const it of e.items) body += `<tr><td>${esc(it.name)}${it.unit ? ` <small>(${esc(it.unit)})</small>` : ''}<br><small>@ ${esc(fmt(it.price, false))}</small></td><td class="num">${esc(fmtNum(it.qty))}</td><td class="num">${esc(fmt(Math.round(it.qty * it.price), false))}</td></tr>`;
      const gross = e.total - (e.roundoff || 0) + (e.discount || 0);
      body += `</table><hr><table>
        ${(e.discount > 0 || e.roundoff) ? `<tr><td>${esc(t('items_total'))}</td><td class="num">${esc(fmt(gross))}</td></tr>` : ''}
        ${e.discount > 0 ? `<tr><td>${esc(t('discount'))}</td><td class="num">− ${esc(fmt(e.discount))}</td></tr>` : ''}
        ${e.roundoff ? `<tr><td>${esc(t('round_off'))}</td><td class="num">${e.roundoff > 0 ? '+ ' : '− '}${esc(fmt(Math.abs(e.roundoff)))}</td></tr>` : ''}
        <tr><td class="b">${esc(t('total'))}</td><td class="num big">${esc(fmt(e.total))}</td></tr>
        <tr><td>${esc(t('col_paid'))}</td><td class="num">${esc(fmt(e.paid))}</td></tr>
        <tr><td>${esc(t('added_to_due'))}</td><td class="num">${esc(fmt(e.total - e.paid))}</td></tr></table>`;
      if (toWords) body += `<div class="words"><small><i>${esc(t('in_words'))}: ${esc(toWords(e.total))}</i></small></div>`;
    } else if (e.type === 'payment') {
      body += `<table><tr><td class="b">${esc(t('tx_payment'))}</td><td class="num big">${esc(fmt(e.amount))}</td></tr></table>`;
    }
    if (e.method) body += `<div>${esc(t('method'))}: ${esc(t('m_' + e.method))}</div>`;
    if (e.note) body += `<div>${esc(e.note === 'Opening due' ? t('opening_due_note') : e.note)}</div>`;
    body += `<hr><table><tr><td class="b">${esc(t('amount_due'))}</td><td class="num big">${esc(fmt(data.dueNow))}</td></tr></table><hr>`;
    if (shop.receiptFooter) body += `<div class="c">${esc(shop.receiptFooter)}</div>`;
    body += '<div class="c"><small>FaceLedger</small></div>';
    return page(body, paper);
  }

  /** Full account statement for a customer. */
  function statement({ detail, shop, t, fmt, fmtDate }) {
    const c = detail.customer;
    let body = header(shop) + `<div class="big">${esc(c.name)}</div><div>${esc(c.phone || '')}</div><div>${esc(fmtDate(Date.now()))}</div><br>`;
    body += `<table class="grid"><tr><th>${esc(t('col_date'))}</th><th>${esc(t('col_details'))}</th><th class="num">${esc(t('col_bill'))}</th><th class="num">${esc(t('col_paid'))}</th><th class="num">${esc(t('col_change'))}</th></tr>`;
    for (const e of [...detail.entries].reverse()) {
      if (e.type === 'void') continue;
      let det = '', bill = '', paid = '', chg = 0;
      if (e.type === 'sale') { det = e.items.map((i) => `${i.name} ×${i.qty}`).join(', '); bill = fmt(e.total, false); paid = fmt(e.paid, false); chg = e.total - e.paid; }
      else if (e.type === 'payment') { det = t('tx_payment'); paid = fmt(e.amount, false); chg = -e.amount; }
      else if (e.type === 'return') { det = t('tx_return'); bill = fmt(e.amount, false); chg = -((e.amount || 0) - (e.refunded || 0)); }
      else { det = t('tx_adjust') + (e.note ? ': ' + (e.note === 'Opening due' ? t('opening_due_note') : e.note) : ''); chg = e.amount; }
      const style = e.voided ? ' style="text-decoration:line-through;color:#888"' : '';
      body += `<tr${style}><td>${esc(fmtDate(e.created_at))}</td><td>${esc(det)}${e.voided ? ' (' + esc(t('voided')) + ')' : ''}</td><td class="num">${esc(bill)}</td><td class="num">${esc(paid)}</td><td class="num">${esc((chg > 0 ? '+' : chg < 0 ? '−' : '') + fmt(Math.abs(chg), false))}</td></tr>`;
    }
    body += `</table><br><div class="r big">${esc(t('amount_due'))}: ${esc(fmt(detail.due))}</div>`;
    return page(body, 'A4');
  }

  function report({ rep, shop, title, t, fmt, fmtNum }) {
    const T = rep.totals;
    let body = header(shop) + `<div class="big">${esc(title)}</div><br><table class="grid">
      <tr><td>${esc(t('rep_billed'))}</td><td class="num">${esc(fmt(T.billed))} (${esc(t('rep_sales_n', { n: T.sales }))})</td></tr>
      <tr><td>${esc(t('rep_collected'))}</td><td class="num">${esc(fmt(T.collected))}</td></tr>
      <tr><td>${esc(t('rep_credit'))}</td><td class="num">${esc(fmt(T.credit))}</td></tr>
      <tr><td>${esc(t('rep_payments'))}</td><td class="num">${esc(fmt(T.payments))}</td></tr>
      <tr><td>${esc(t('rep_net'))}</td><td class="num">${esc(fmt(T.netDueChange))}</td></tr>
      <tr><td>${esc(t('rep_outstanding'))}</td><td class="num">${esc(fmt(rep.outstanding))}</td></tr></table><br>`;
    body += `<div class="b">${esc(t('rep_items'))}</div><table class="grid">${rep.items.map((i) => `<tr><td>${esc(i.name)}</td><td class="num">${esc(fmtNum(i.qty))}</td><td class="num">${esc(fmt(i.amount))}</td></tr>`).join('')}</table><br>`;
    body += `<div class="b">${esc(t('rep_debtors'))}</div><table class="grid">${rep.debtors.map((d) => `<tr><td>${esc(d.name)}</td><td>${esc(d.phone || '')}</td><td class="num">${esc(fmt(d.due))}</td></tr>`).join('')}</table>`;
    return page(body, 'A4');
  }

  root.Receipts = { receipt, statement, report, esc };
})(window);
