import { useSyncExternalStore } from 'react';
import { ChevronDown, Monitor, Moon, Sun } from 'lucide-react';

declare global {
  interface Window {
    dsBalanceTheme: {
      getPreference: () => keyof typeof options;
      setPreference: (value: string) => void;
      subscribe: (listener: () => void) => () => void;
    };
  }
}

const options = {
  system: { text: '跟随系统', icon: Monitor },
  dark: { text: '暗黑', icon: Moon },
  light: { text: '亮色', icon: Sun },
};

export function ThemePicker() {
  const { getPreference, setPreference, subscribe } = window.dsBalanceTheme;
  const preference = useSyncExternalStore(subscribe, getPreference);
  const Icon = options[preference].icon;
  return (
    <div className="theme-picker">
      <Icon size={15} className="theme-icon" aria-hidden="true" />
      <select
        aria-label="外观主题"
        value={preference}
        onChange={(event) => setPreference(event.target.value)}
      >
        {Object.entries(options).map(([value, { text }]) => (
          <option key={value} value={value}>
            {text}
          </option>
        ))}
      </select>
      <ChevronDown size={15} className="theme-chevron" aria-hidden="true" />
    </div>
  );
}
