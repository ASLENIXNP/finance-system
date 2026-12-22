import { useEffect, useState } from 'react';
import { CheckCircle2, CircleAlert, Info, X } from 'lucide-react';
import { notificationEventName, type Notification } from '../lib/notifications';

const styles = {
  success: 'border-emerald-200 bg-emerald-50 text-emerald-900',
  error: 'border-rose-200 bg-rose-50 text-rose-900',
  warning: 'border-amber-200 bg-amber-50 text-amber-900',
  info: 'border-blue-200 bg-blue-50 text-blue-900',
};

export default function NotificationCenter() {
  const [items, setItems] = useState<Notification[]>([]);
  useEffect(() => {
    const receive = (event: Event) => {
      const item = (event as CustomEvent<Notification>).detail;
      setItems(current => [...current, item].slice(-4));
      window.setTimeout(() => setItems(current => current.filter(value => value.id !== item.id)), 6500);
    };
    window.addEventListener(notificationEventName, receive);
    return () => window.removeEventListener(notificationEventName, receive);
  }, []);
  return <div className="fixed right-4 top-4 z-[100] flex w-[min(26rem,calc(100vw-2rem))] flex-col gap-2" aria-live="polite" aria-atomic="true">
    {items.map(item => <div key={item.id} role={item.kind === 'error' ? 'alert' : 'status'} className={`flex gap-3 rounded-2xl border p-4 shadow-lg ${styles[item.kind]}`}>
      {item.kind === 'success' ? <CheckCircle2 className="mt-0.5 shrink-0" size={19} /> : item.kind === 'info' ? <Info className="mt-0.5 shrink-0" size={19} /> : <CircleAlert className="mt-0.5 shrink-0" size={19} />}
      <div className="min-w-0 flex-1"><p className="text-sm font-bold">{item.title}</p><p className="mt-0.5 text-xs leading-relaxed">{item.message}</p></div>
      <button type="button" aria-label="Dismiss notification" onClick={() => setItems(current => current.filter(value => value.id !== item.id))} className="rounded-lg p-1 opacity-70 hover:bg-black/5 hover:opacity-100"><X size={16} /></button>
    </div>)}
  </div>;
}
