import type { Document } from './model'
import { documentDetails } from './document-layout'
import { httpsUrlSchema } from './model'

export function DocumentPreview({ document, fingerprint }: { document: Document; fingerprint: string }) {
  const { invoice: i, payment, amounts, money, title, number, date, summary } = documentDetails(document)
  return <article className={`document template-${i.template.toLowerCase()} accent-${i.accent}`} aria-label={`${title} preview`}>
    <header className="document-heading">
      <div>{i.business.logo && <img className="business-logo" src={i.business.logo} alt={`${i.business.name} logo`} />}
        <h2>{i.business.name || 'Your business'}</h2><p className="plain-text">{i.business.address}</p>
        <p>{i.business.email}<br />{i.business.phone}</p>
        {i.business.website && httpsUrlSchema.safeParse(i.business.website).success &&
          <a href={i.business.website} target="_blank" rel="noopener noreferrer nofollow">{i.business.website}</a>}
        {i.business.taxId && <p>Tax/VAT ID: {i.business.taxId}</p>}
      </div>
      <div><h2>{title}</h2><strong>{number}</strong><p>Date: {date}</p>
        {payment ? <p>Invoice: {i.number}</p> : <p>Due: {i.dueDate}</p>}
        {amounts.balance === 0 && i.payments.length > 0 && <strong className="paid-stamp">PAID</strong>}
      </div>
    </header>
    <section><h3>{payment ? 'Received from' : 'Bill to'}</h3>
      <strong>{i.customer.name}</strong><p className="plain-text">{i.customer.address}</p><p>{i.customer.email}<br />{i.customer.phone}</p>
    </section>
    <div className="table-scroll"><table className="document-items">
      <thead><tr><th scope="col">Description</th><th scope="col">Qty</th><th scope="col">Unit price</th><th scope="col">Tax</th></tr></thead>
      <tbody>{i.items.map(item => <tr key={item.id}><td className="plain-text">{item.description}</td>
        <td>{item.quantity}</td><td>{money(item.unitPrice)}</td><td>{item.taxBps / 100}%</td></tr>)}</tbody>
    </table></div>
    <p>Document tax: {i.taxBps / 100}% · Currency: {i.currency}</p>
    <dl className="document-totals">{summary.map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}</dl>
    {payment && <section><h3>Payment recorded by sender</h3><p>{payment.method} · {payment.date}</p><p className="plain-text">Reference: {payment.reference || '—'}</p></section>}
    {i.business.paymentInstructions && <section><h3>Payment instructions</h3><p className="plain-text">{i.business.paymentInstructions}</p></section>}
    {i.notes && <section><h3>Notes</h3><p className="plain-text">{i.notes}</p></section>}
    {i.terms && <section><h3>Terms</h3><p className="plain-text">{i.terms}</p></section>}
    <footer><p className="plain-text">{i.business.footer}</p><p>Key fingerprint: <strong>{fingerprint || 'Unavailable'}</strong></p>
      <p className="integrity-note">A signature proves integrity, not identity. Bill-Me does not verify businesses or process payments.</p>
    </footer>
  </article>
}
