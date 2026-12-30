import type { ReactNode } from 'react';

export interface NavItem {
  href: string;
  /** Key under "nav" in mn.json. */
  labelKey: 'home' | 'questions' | 'apps' | 'search';
  icon: ReactNode;
}

function HomeIcon() {
  return (
    <svg
      viewBox="0 0 24 24"
      width="20"
      height="20"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      aria-hidden="true"
    >
      <path
        d="M3 10.5 12 3l9 7.5V20a1 1 0 0 1-1 1h-5v-6H9v6H4a1 1 0 0 1-1-1z"
        strokeLinejoin="round"
      />
    </svg>
  );
}

function QuestionIcon() {
  return (
    <svg
      viewBox="0 0 24 24"
      width="20"
      height="20"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      aria-hidden="true"
    >
      <path d="M4 5h16v11H9l-5 4z" strokeLinejoin="round" />
      <path d="M10 9a2 2 0 1 1 2.8 1.8c-.5.3-.8.7-.8 1.2" strokeLinecap="round" />
      <path d="M12 14.2v.1" strokeLinecap="round" />
    </svg>
  );
}

function AppsIcon() {
  return (
    <svg
      viewBox="0 0 24 24"
      width="20"
      height="20"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      aria-hidden="true"
    >
      <path d="M12 3 4 7v10l8 4 8-4V7z" strokeLinejoin="round" />
      <path d="m4 7 8 4 8-4M12 11v10" strokeLinejoin="round" />
    </svg>
  );
}

function SearchIcon() {
  return (
    <svg
      viewBox="0 0 24 24"
      width="20"
      height="20"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      aria-hidden="true"
    >
      <circle cx="11" cy="11" r="6.5" />
      <path d="m16 16 4.5 4.5" strokeLinecap="round" />
    </svg>
  );
}

/**
 * Menu items. A page gets its menu item in the same step that builds the page
 * (search in step 5, programs in step 4, questions in step 3), so no item ever leads nowhere.
 */
export const NAV_ITEMS: NavItem[] = [
  { href: '/', labelKey: 'home', icon: <HomeIcon /> },
  { href: '/questions', labelKey: 'questions', icon: <QuestionIcon /> },
  { href: '/apps', labelKey: 'apps', icon: <AppsIcon /> },
  { href: '/search', labelKey: 'search', icon: <SearchIcon /> },
];
