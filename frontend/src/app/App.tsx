import { useEffect } from 'react';
import { Navigate, Route, Routes } from 'react-router-dom';
import { useAuth } from '../stores/auth';
import { LoginPage, RegisterPage } from '../features/auth/AuthPages';
import { Dashboard } from '../features/auth/Dashboard';

export function App() {
  const { me, ready, init } = useAuth();
  useEffect(() => { init(); }, [init]);
  if (!ready) return <p className="p-8">Loading...</p>;
  return <Routes>
    <Route path="/login" element={me ? <Navigate to="/" /> : <LoginPage />} />
    <Route path="/register" element={me ? <Navigate to="/" /> : <RegisterPage />} />
    <Route path="/" element={me ? <Dashboard /> : <Navigate to="/login" />} />
  </Routes>;
}
