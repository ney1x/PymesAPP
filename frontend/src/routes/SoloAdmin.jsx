import { Navigate, Outlet } from 'react-router-dom';
import { useAuth } from '../context/AuthContext';

// Pantallas del ADMIN global de la app (no del dueño de una PYME). Solo evita
// mostrar una pantalla inútil: quien protege los datos es el backend.
export default function SoloAdmin() {
  const { user } = useAuth();
  return user?.rol === 'ADMIN' ? <Outlet /> : <Navigate to="/" replace />;
}
