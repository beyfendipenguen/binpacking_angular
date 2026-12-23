import { AppNotification } from '@features/interfaces/messaging.interface';

export interface MessagingState {
  unreadNotifications: number;
  unreadMessages: number;
  /** null: sunucudan henüz öğrenilmedi */
  pendingAnnouncements: string[] | null;
  notifications: AppNotification[];
  notificationsLoading: boolean;
}

export const initialMessagingState: MessagingState = {
  unreadNotifications: 0,
  unreadMessages: 0,
  pendingAnnouncements: null,
  notifications: [],
  notificationsLoading: false,
};
