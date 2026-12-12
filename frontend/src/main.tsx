import React from 'react';
import { createRoot } from 'react-dom/client';
import { BrowserRouter, Link, Route, Routes } from 'react-router-dom';
import { QueryClientProvider } from '@tanstack/react-query';
import { Layout } from './app';
import { CartProvider } from './components/cart';
import { CartPage, CheckoutPage, ConfirmationPage, Storefront } from './components/storefront';
import { TrackingPage } from './components/tracking';
import { Admin, Login } from './components/admin';
import { queryClient } from './lib/query-client';
import './styles.css';
createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <QueryClientProvider client={queryClient}>
      <BrowserRouter>
        <CartProvider>
          <Routes>
            <Route element={<Layout />}>
              <Route index element={<Storefront />} />
              <Route path="cart" element={<CartPage />} />
              <Route path="checkout" element={<CheckoutPage />} />
              <Route path="order-confirmation" element={<ConfirmationPage />} />
              <Route path="track" element={<TrackingPage />} />
              <Route path="login" element={<Login />} />
              <Route path="admin/*" element={<Admin />} />
              <Route
                path="*"
                element={
                  <p className="empty-state">
                    Page not found. <Link to="/">Return to the shop</Link>
                  </p>
                }
              />
            </Route>
          </Routes>
        </CartProvider>
      </BrowserRouter>
    </QueryClientProvider>
  </React.StrictMode>,
);
