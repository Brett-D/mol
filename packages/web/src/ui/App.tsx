import { mode } from '../state/store.ts';
import { ModeChooser } from './ModeChooser.tsx';
import { PhoneShell } from './phone/PhoneShell.tsx';
import { Desktop } from './xp/Desktop.tsx';

export function App() {
  if (!mode.value) return <ModeChooser />;
  return mode.value === 'xp' ? <Desktop /> : <PhoneShell />;
}
