import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { WalletPage } from './pages/WalletPage';
import './styles.css';

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <WalletPage />
  </StrictMode>,
);
