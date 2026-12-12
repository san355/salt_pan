import { Navigate, Route, Routes } from 'react-router-dom';
import { useAuth } from '../hooks/useAuth';
import ErpLayout from '../layouts/ErpLayout';
import LoginPage from '../pages/LoginPage';
import DashboardPage from '../pages/DashboardPage';
import ProfileSecurityPage from '../pages/ProfileSecurityPage';
import DailyEntriesPage from '../modules/DailyEntriesPage';
import WaterManagementPage from '../modules/WaterManagementPage';
import DensityWeatherPage from '../modules/DensityWeatherPage';
import GypsumPage from '../modules/GypsumPage';
import SaltProductionPage from '../modules/SaltProductionPage';
import LabourPage from '../modules/LabourPage';
import MachineryPage from '../modules/MachineryPage';
import InventoryPage from '../modules/InventoryPage';
import DispatchPage from '../modules/DispatchPage';
import ExpensesPage from '../modules/ExpensesPage';
import ApprovalsPage from '../modules/ApprovalsPage';
import ReportsPage from '../modules/ReportsPage';
import AdminUsersSettingsPage from '../modules/AdminUsersSettingsPage';
import PlotWiseEntriesPage from '../modules/PlotWiseEntriesPage';
import UserPanAssignmentsPage from '../modules/UserPanAssignmentsPage';
import AllPansPage from '../modules/AllPansPage';
import PanDataPage from '../modules/PanDataPage';
import ExceptionsPage from '../modules/ExceptionsPage';
import TargetConfigurationPage from '../modules/TargetConfigurationPage';
import DailyPanEntryPage from '../modules/DailyPanEntryPage';
import CrystallizerCyclePage from '../modules/CrystallizerCyclePage';
import DailyValidationApprovalPage from '../modules/DailyValidationApprovalPage';
import MdAiPage from '../modules/MdAiPage';

function ProtectedRoute({ children, roles }) {
  const { user, loading } = useAuth();
  if (loading) return <div className="state-box">Verifying session...</div>;
  if (!user) return <Navigate to="/login" replace />;
  if (roles && !roles.includes(user.role)) {
    return <Navigate to="/dashboard" replace />;
  }
  return children;
}

export default function AppRoutes() {
  const { user } = useAuth();

  return (
    <Routes>
      <Route path="/login" element={user ? <Navigate to="/dashboard" replace /> : <LoginPage />} />

      <Route
        path="/"
        element={
          <ProtectedRoute>
            <ErpLayout />
          </ProtectedRoute>
        }
      >
        <Route index element={<Navigate to="/dashboard" replace />} />
        <Route path="dashboard" element={<ProtectedRoute roles={['SUPERVISOR', 'MANAGER', 'MD', 'PA']}><DashboardPage /></ProtectedRoute>} />
        <Route path="daily-entries" element={<ProtectedRoute roles={['SUPERVISOR', 'MANAGER', 'MD']}><DailyEntriesPage /></ProtectedRoute>} />
        <Route path="approvals" element={<ProtectedRoute roles={['MANAGER']}><ApprovalsPage /></ProtectedRoute>} />
        <Route path="water" element={<ProtectedRoute roles={['SUPERVISOR', 'MANAGER', 'MD']}><WaterManagementPage /></ProtectedRoute>} />
        <Route path="density" element={<ProtectedRoute roles={['SUPERVISOR', 'MANAGER', 'MD']}><DensityWeatherPage /></ProtectedRoute>} />
        <Route path="gypsum" element={<ProtectedRoute roles={['SUPERVISOR', 'MANAGER', 'MD']}><GypsumPage /></ProtectedRoute>} />
        <Route path="salt-production" element={<ProtectedRoute roles={['SUPERVISOR', 'MANAGER', 'MD']}><SaltProductionPage /></ProtectedRoute>} />
        <Route path="labour" element={<ProtectedRoute roles={['SUPERVISOR', 'MANAGER', 'MD']}><LabourPage /></ProtectedRoute>} />
        <Route path="machinery" element={<ProtectedRoute roles={['SUPERVISOR', 'MANAGER', 'MD']}><MachineryPage /></ProtectedRoute>} />
        <Route
          path="inventory"
          element={
            <ProtectedRoute roles={['MANAGER', 'MD']}>
              <InventoryPage />
            </ProtectedRoute>
          }
        />
        <Route
          path="dispatch"
          element={
            <ProtectedRoute roles={['MANAGER', 'MD']}>
              <DispatchPage />
            </ProtectedRoute>
          }
        />
        <Route path="expenses" element={<ProtectedRoute roles={['MANAGER', 'MD']}><ExpensesPage /></ProtectedRoute>} />
        <Route path="reports" element={<ProtectedRoute roles={['SUPERVISOR', 'MANAGER', 'MD']}><ReportsPage /></ProtectedRoute>} />
        <Route path="plot-entries" element={<ProtectedRoute roles={['SUPERVISOR', 'MANAGER', 'MD']}><PlotWiseEntriesPage /></ProtectedRoute>} />
        <Route path="all-pans" element={<ProtectedRoute roles={['SUPERVISOR', 'MANAGER', 'MD']}><AllPansPage /></ProtectedRoute>} />
        <Route path="pan-data" element={<ProtectedRoute roles={['SUPERVISOR', 'MANAGER', 'MD', 'PA']}><PanDataPage /></ProtectedRoute>} />
        <Route path="user-pan-assignments" element={<ProtectedRoute roles={['MANAGER', 'MD']}><UserPanAssignmentsPage /></ProtectedRoute>} />
        <Route path="exceptions" element={<ProtectedRoute roles={['MANAGER', 'MD', 'PA']}><ExceptionsPage /></ProtectedRoute>} />
        <Route path="production/targets" element={<ProtectedRoute roles={['MANAGER', 'MD', 'ADMIN']}><TargetConfigurationPage /></ProtectedRoute>} />
        <Route path="production/pan-entry" element={<ProtectedRoute roles={['SUPERVISOR', 'MANAGER', 'ADMIN']}><DailyPanEntryPage /></ProtectedRoute>} />
        <Route path="production/crystallizer-cycles" element={<ProtectedRoute roles={['SUPERVISOR', 'MANAGER', 'MD', 'PA', 'ADMIN']}><CrystallizerCyclePage /></ProtectedRoute>} />
        <Route path="production/validation-approval" element={<ProtectedRoute roles={['MANAGER', 'MD', 'PA', 'ADMIN']}><DailyValidationApprovalPage /></ProtectedRoute>} />
        <Route path="users" element={<ProtectedRoute roles={['MD']}><AdminUsersSettingsPage /></ProtectedRoute>} />
        <Route path="md-ai" element={<ProtectedRoute roles={['MD']}><MdAiPage /></ProtectedRoute>} />
        <Route path="profile" element={<ProfileSecurityPage />} />
      </Route>

      <Route path="*" element={<Navigate to="/dashboard" replace />} />
    </Routes>
  );
}
