import { useAuth } from '../hooks/useAuth';
import SupervisorDashboard from './SupervisorDashboard';
import ManagerDashboard from './ManagerDashboard';
import MdDashboard from './MdDashboard';

export default function DashboardPage() {
  const { user } = useAuth();
  if (user?.role === 'MD') return <MdDashboard />;
  if (user?.role === 'MANAGER') return <ManagerDashboard />;
  return <SupervisorDashboard />;
}
