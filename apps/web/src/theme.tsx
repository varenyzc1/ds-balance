import { useSyncExternalStore } from 'react';
import { Monitor, Moon, Sun } from 'lucide-react';
import { Select } from './select';

declare global {
  interface Window {
    dsBalanceTheme: {
      getPreference: () => string;
      setPreference: (value: string) => void;
      subscribe: (listener: () => void) => () => void;
    };
  }
}

const options = [
  { value: 'system', text: '跟随系统', icon: Monitor },
  { value: 'dark', text: '暗黑', icon: Moon },
  { value: 'light', text: '亮色', icon: Sun },
].map(({ value, text, icon: Icon }) => ({
  value,
  text,
  label: (
    <span className="theme-choice">
      <Icon size={15} aria-hidden="true" />
      {text}
    </span>
  ),
}));

export function ThemePicker() {
  const { getPreference, setPreference, subscribe } = window.dsBalanceTheme;
  const preference = useSyncExternalStore(subscribe, getPreference);
  return (
    <div className="theme-picker">
      <Select ariaLabel="外观主题" value={preference} options={options} onChange={setPreference} />
    </div>
  );
}
