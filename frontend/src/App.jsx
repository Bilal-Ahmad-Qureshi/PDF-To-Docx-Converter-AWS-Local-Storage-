import React, { useState, useEffect } from 'react';
import { BrowserRouter, Routes, Route, Navigate } from 'react-router-dom';
import axios from 'axios';
import LoginPage from './pages/LoginPage';
import RegisterPage from './pages/RegisterPage';
import DashboardPage from './pages/DashboardPage';

const API_BASE = 'https://pdf-architect-api-24012-pk.onrender.com/api';

export default function App() {
  const [token, setToken] = useState(localStorage.getItem('token') || '');
  const [userEmail, setUserEmail] = useState(localStorage.getItem('userEmail') || '');
  const [storageType, setStorageType] = useState('local');

  useEffect(() => {
    fetchStorageConfig();
  }, []);

  const fetchStorageConfig = async () => {
    try {
      const res = await axios.get(`${API_BASE}/config/storage`);
      setStorageType(res.data.storageType);
    } catch (err) {
      console.error('Failed to load storage config', err);
    }
  };

  const handleToggleStorage = async (type) => {
    try {
      const res = await axios.post(`${API_BASE}/config/storage`, { storageType: type });
      setStorageType(res.data.storageType);
    } catch (err) {
      console.error('Failed to update storage type', err);
    }
  };

  const handleLogin = (newToken, email) => {
    setToken(newToken);
    setUserEmail(email);
    localStorage.setItem('token', newToken);
    localStorage.setItem('userEmail', email);
  };

  const handleLogout = () => {
    setToken('');
    setUserEmail('');
    localStorage.removeItem('token');
    localStorage.removeItem('userEmail');
  };

  return (
    <BrowserRouter>
      <Routes>
        <Route
          path="/login"
          element={!token ? <LoginPage onLogin={handleLogin} /> : <Navigate to="/dashboard" replace />}
        />
        <Route
          path="/register"
          element={!token ? <RegisterPage /> : <Navigate to="/dashboard" replace />}
        />
        <Route
          path="/dashboard"
          element={
            token ? (
              <DashboardPage
                token={token}
                userEmail={userEmail}
                onLogout={handleLogout}
                storageType={storageType}
                onToggleStorage={handleToggleStorage}
              />
            ) : (
              <Navigate to="/login" replace />
            )
          }
        />
        <Route path="*" element={<Navigate to={token ? "/dashboard" : "/login"} replace />} />
      </Routes>
    </BrowserRouter>
  );
}
