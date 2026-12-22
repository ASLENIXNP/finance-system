export type NotificationKind = 'success' | 'error' | 'warning' | 'info';

export type Notification = {
  id: string;
  kind: NotificationKind;
  message: string;
  title?: string;
};

const eventName = 'aslenix:notification';

const publish = (kind: NotificationKind, message: string, title?: string) => {
  window.dispatchEvent(new CustomEvent<Notification>(eventName, {
    detail: { id: crypto.randomUUID(), kind, message, title },
  }));
};

export const notify = {
  success: (message: string, title = 'Completed') => publish('success', message, title),
  error: (message: string, title = 'Action required') => publish('error', message, title),
  warning: (message: string, title = 'Please review') => publish('warning', message, title),
  info: (message: string, title = 'Information') => publish('info', message, title),
};

export const notificationEventName = eventName;
