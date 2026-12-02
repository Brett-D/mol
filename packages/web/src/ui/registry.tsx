import type { FunctionComponent } from 'preact';
import { conversations, me, userName } from '../state/store.ts';
import type { Win, WinKind } from '../state/windows.ts';
import { APP_ICON, ui } from './components/common.tsx';
import { Admin } from './windows/Admin.tsx';
import { BuddyList } from './windows/BuddyList.tsx';
import { imTitle, IMWindow, RoomWindow } from './windows/Conversation.tsx';
import {
  AddBuddy,
  Alert,
  AwayWindow,
  GetInfo,
  InviteIn,
  InviteOut,
  NewRoom,
  PasswordWindow,
  Prefs,
  ProfileWindow,
} from './windows/Dialogs.tsx';
import { DisplayProperties } from './windows/Display.tsx';
import { MyUploads } from './windows/Uploads.tsx';
import { NotifyHelper } from './windows/Notify.tsx';
import { PictureViewer } from './windows/Picture.tsx';
import { GameHost, GamesFolder } from './games/Host.tsx';
import { GAMES_ICON, gameById } from './games/catalog.ts';
import { About, Chats, MyComputer, ReadMe, RecycleBin } from './windows/Flavor.tsx';
import { RoomLinkWindow } from './windows/RoomLink.tsx';
import { SignOn } from './windows/SignOn.tsx';
import { Recover, RecoveryCode, Reset, Signup } from './windows/Signup.tsx';

export interface WinDef {
  component: FunctionComponent;
  title: (w: Win) => string;
  /** Shorter title for Messenger mode's header bar. */
  phoneTitle?: (w: Win) => string;
  icon: (w: Win) => string;
  resizable?: boolean | ((w: Win) => boolean);
  minimizable?: boolean;
}

const fixed = { resizable: false };

export const isResizable = (w: Win) => {
  const r = REGISTRY[w.kind].resizable;
  return typeof r === 'function' ? r(w) : r !== false;
};

export const REGISTRY: Record<WinKind, WinDef> = {
  signon: { component: SignOn, title: () => 'Sign On', phoneTitle: () => 'MOL', icon: () => APP_ICON, ...fixed },
  signup: { component: Signup, title: () => 'Get a Screen Name', icon: () => APP_ICON, ...fixed },
  recover: { component: Recover, title: () => 'Forgot Password', icon: () => APP_ICON, ...fixed },
  reset: { component: Reset, title: () => 'Reset Password', icon: () => APP_ICON, ...fixed },
  'recovery-code': { component: RecoveryCode, title: () => 'Your Recovery Code', icon: () => APP_ICON, ...fixed },
  buddylist: {
    component: BuddyList,
    title: () => `${me.value?.displayName ?? ''}'s Buddy List`,
    phoneTitle: () => 'Buddies',
    icon: () => APP_ICON,
  },
  im: {
    component: IMWindow,
    title: (w) => imTitle(w.props.convId),
    phoneTitle: (w) => {
      const c = conversations.value.get(w.props.convId);
      const other = c?.members.find((m) => m !== me.value?.id);
      return other ? userName(other) : 'IM';
    },
    icon: () => ui('im'),
  },
  room: {
    component: RoomWindow,
    title: (w) => `Chat: ${conversations.value.get(w.props.convId)?.name ?? ''}`,
    phoneTitle: (w) => conversations.value.get(w.props.convId)?.name ?? 'Chat',
    icon: () => ui('chat'),
  },
  info: { component: GetInfo, title: (w) => `Buddy Info: ${userName(w.props.userId)}`, phoneTitle: (w) => userName(w.props.userId), icon: () => ui('info') },
  away: { component: AwayWindow, title: () => 'Away Message', icon: () => ui('away') },
  prefs: { component: Prefs, title: () => 'MOL Preferences', phoneTitle: () => 'Settings', icon: () => ui('setup') },
  admin: { component: Admin, title: () => 'MOL Admin', icon: () => ui('setup') },
  addbuddy: { component: AddBuddy, title: () => 'Add Buddy', icon: () => ui('addbuddy') },
  newroom: { component: NewRoom, title: () => 'Start a Chat Room', icon: () => ui('chat'), ...fixed },
  invite: { component: InviteOut, title: () => 'Invite Buddies', icon: () => ui('chat') },
  'invite-in': { component: InviteIn, title: () => 'Chat Invitation', icon: () => ui('chat'), ...fixed },
  alert: { component: Alert, title: (w) => w.props.title ?? 'MOL', icon: () => ui('info'), ...fixed, minimizable: false },
  readme: { component: ReadMe, title: () => 'Read Me.txt - Notepad', phoneTitle: () => 'Read Me', icon: () => '/ui/desk-readme.png' },
  computer: { component: MyComputer, title: () => 'My Computer', icon: () => '/ui/desk-computer.png' },
  recycle: { component: RecycleBin, title: () => 'Recycle Bin', icon: () => '/ui/desk-recycle.png', ...fixed },
  profile: { component: ProfileWindow, title: () => 'Edit Profile & Buddy Icon', phoneTitle: () => 'Profile', icon: () => ui('info') },
  password: { component: PasswordWindow, title: (w) => (w.props.recovery ? 'New Recovery Code' : 'Change Password'), icon: () => ui('setup'), ...fixed },
  chats: { component: Chats, title: () => 'My Chats', phoneTitle: () => 'Chats', icon: () => ui('chat') },
  roomlink: { component: RoomLinkWindow, title: () => 'Chat Room Invite Link', phoneTitle: () => 'Invite link', icon: () => ui('link') },
  display: { component: DisplayProperties, title: () => 'Display Properties', phoneTitle: () => 'Wallpaper', icon: () => ui('image'), ...fixed },
  notify: { component: () => <div class="pad scroll" style={{ height: '100%' }}><NotifyHelper /></div>, title: () => 'Install MOL & Notifications', phoneTitle: () => 'Notifications', icon: () => APP_ICON },
  games: { component: GamesFolder, title: () => 'Games', icon: () => GAMES_ICON },
  game: {
    component: GameHost,
    title: (w) => gameById(w.props.game)?.name ?? 'Game',
    icon: (w) => gameById(w.props.game)?.icon ?? GAMES_ICON,
    resizable: (w) => gameById(w.props.game)?.resizable !== false,
  },
  picture: { component: PictureViewer, title: () => 'MOL Picture Viewer', phoneTitle: () => 'Picture', icon: () => ui('image') },
  uploads: { component: MyUploads, title: () => 'My Uploads', icon: () => ui('image') },
  about: { component: About, title: () => 'About MOL', icon: () => APP_ICON, ...fixed, minimizable: false },
};
