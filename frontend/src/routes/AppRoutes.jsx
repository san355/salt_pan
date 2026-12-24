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
import SaltHarvestSchedulePage from '../modules/SaltHarvestSchedulePage';
import LabourPage from '../modules/LabourPage';
import MachineryPage from '../modules/MachineryPage';
import InventoryPage from '../modules/InventoryPage';
import DispatchPage from '../modules/DispatchPage';
import ExpensesPage from '../modules/OtherExpensesPage';
import ApprovalsPage from '../modules/ApprovalsPage';
import ReportsPage from '../modules/ReportsPage';
import PlotWiseEntriesPage from '../modules/PlotWiseEntriesPage';
import UserPanAssignmentsPage from '../modules/UserPanAssignmentsPage';
import AllPansPage from '../modules/AllPansPage';
import PanDataPage from '../modules/PanDataPage';
import ExceptionsPage from '../modules/ExceptionsPage';
import TargetConfigurationPage from '../modules/TargetConfigurationPage';
import DailyPanEntryPage from '../modules/DailyPanEntryPage';
import CrystallizerCyclePage from '../modules/CrystallizerCyclePage';
import DailyValidationApprovalPage from '../modules/DailyValidationApprovalPage';
import MasterFormPage from '../modules/MasterFormPage';
import SalesPage from '../modules/SalesPage';
import ProductWeighmentPage from '../modules/ProductWeighmentPage';
import PurchaseOrdersPage from '../modules/PurchaseOrdersPage';
import GrnPage from '../modules/GrnPage';
import DeliveryChallanPage from '../modules/DeliveryChallanPage';
import ReminderCalendarPage from '../modules/ReminderCalendarPage';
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
        <Route path="master" element={<ProtectedRoute roles={['SUPERVISOR', 'MANAGER', 'MD', 'PA', 'ADMIN']}><MasterFormPage /></ProtectedRoute>} />
        <Route path="daily-entries" element={<ProtectedRoute roles={['MANAGER', 'PA']}><DailyEntriesPage /></ProtectedRoute>} />
        <Route path="approvals" element={<ProtectedRoute roles={['SUPERVISOR', 'MANAGER', 'MD', 'PA']}><ApprovalsPage /></ProtectedRoute>} />
        <Route path="water" element={<ProtectedRoute roles={['SUPERVISOR', 'MANAGER', 'MD', 'PA']}><WaterManagementPage /></ProtectedRoute>} />
        <Route path="density" element={<ProtectedRoute roles={['SUPERVISOR', 'MANAGER', 'MD', 'PA']}><DensityWeatherPage /></ProtectedRoute>} />
        <Route path="gypsum" element={<ProtectedRoute roles={['SUPERVISOR', 'MANAGER', 'MD', 'PA']}><GypsumPage /></ProtectedRoute>} />
        <Route path="salt-production" element={<ProtectedRoute roles={['SUPERVISOR', 'MANAGER', 'MD', 'PA']}><SaltProductionPage /></ProtectedRoute>} />
        <Route path="salt-harvest" element={<ProtectedRoute roles={['SUPERVISOR', 'MANAGER', 'MD', 'PA', 'ADMIN']}><SaltHarvestSchedulePage /></ProtectedRoute>} />
        <Route path="labour" element={<ProtectedRoute roles={['SUPERVISOR', 'MANAGER', 'MD', 'PA']}><LabourPage /></ProtectedRoute>} />
        <Route path="machinery" element={<ProtectedRoute roles={['SUPERVISOR', 'MANAGER', 'MD', 'PA']}><MachineryPage /></ProtectedRoute>} />
        <Route path="product-weighing" element={<Navigate to="/product-weighing/capture" replace />} />
        <Route path="product-weighing/*" element={<ProtectedRoute roles={['SUPERVISOR', 'MANAGER', 'MD', 'PA', 'ADMIN']}><ProductWeighmentPage /></ProtectedRoute>} />
        <Route path="sales" element={<Navigate to="/sales/bill" replace />} />
        <Route path="sales/bill" element={<ProtectedRoute roles={['MANAGER', 'MD', 'PA', 'ADMIN']}><SalesPage viewMode="bill" /></ProtectedRoute>} />
        <Route path="sales/history" element={<ProtectedRoute roles={['MANAGER', 'MD', 'PA', 'ADMIN']}><SalesPage viewMode="history" /></ProtectedRoute>} />
        <Route path="purchase-orders" element={<ProtectedRoute roles={['SUPERVISOR', 'MANAGER', 'MD', 'PA', 'ADMIN']}><PurchaseOrdersPage /></ProtectedRoute>} />
        <Route path="grns" element={<ProtectedRoute roles={['SUPERVISOR', 'MANAGER', 'MD', 'PA', 'ADMIN']}><GrnPage /></ProtectedRoute>} />
        <Route path="delivery-challans" element={<ProtectedRoute roles={['SUPERVISOR', 'MANAGER', 'MD', 'PA', 'ADMIN']}><DeliveryChallanPage /></ProtectedRoute>} />
        <Route
          path="inventory"
          element={
            <ProtectedRoute roles={['SUPERVISOR', 'MANAGER', 'MD', 'PA']}>
              <InventoryPage />
            </ProtectedRoute>
          }
        />
        <Route
          path="dispatch"
          element={
            <ProtectedRoute roles={['SUPERVISOR', 'MANAGER', 'MD', 'PA']}>
              <DispatchPage />
            </ProtectedRoute>
          }
        />
        <Route path="expenses" element={<ProtectedRoute roles={['SUPERVISOR', 'MANAGER', 'MD', 'PA']}><ExpensesPage /></ProtectedRoute>} />
        <Route path="reports" element={<ProtectedRoute roles={['SUPERVISOR', 'MANAGER', 'MD', 'PA']}><ReportsPage /></ProtectedRoute>} />
        <Route path="plot-entries" element={<ProtectedRoute roles={['SUPERVISOR', 'MANAGER', 'MD', 'PA']}><PlotWiseEntriesPage /></ProtectedRoute>} />
        <Route path="calendar" element={<ProtectedRoute roles={['SUPERVISOR', 'MANAGER', 'MD', 'PA', 'ADMIN']}><ReminderCalendarPage /></ProtectedRoute>} />
        <Route path="all-pans" element={<ProtectedRoute roles={['PA', 'ADMIN']}><AllPansPage /></ProtectedRoute>} />
        <Route path="pan-data" element={<ProtectedRoute roles={['SUPERVISOR', 'MANAGER', 'MD', 'PA']}><PanDataPage /></ProtectedRoute>} />
        <Route path="user-pan-assignments" element={<ProtectedRoute roles={['MANAGER', 'PA', 'MD']}><UserPanAssignmentsPage /></ProtectedRoute>} />
        <Route path="exceptions" element={<ProtectedRoute roles={['MANAGER', 'MD', 'PA']}><ExceptionsPage /></ProtectedRoute>} />
        <Route path="production/targets" element={<ProtectedRoute roles={['MANAGER', 'MD', 'ADMIN']}><TargetConfigurationPage /></ProtectedRoute>} />
        <Route path="production/pan-entry" element={<ProtectedRoute roles={['ADMIN']}><DailyPanEntryPage /></ProtectedRoute>} />
        <Route path="production/crystallizer-cycles" element={<ProtectedRoute roles={['SUPERVISOR', 'MANAGER', 'MD', 'PA', 'ADMIN']}><CrystallizerCyclePage /></ProtectedRoute>} />
        <Route path="production/validation-approval" element={<ProtectedRoute roles={['PA', 'ADMIN']}><DailyValidationApprovalPage /></ProtectedRoute>} />
        <Route path="users" element={<Navigate to="/master?tab=users" replace />} />
        <Route path="md-ai" element={<ProtectedRoute roles={['MD']}><MdAiPage /></ProtectedRoute>} />
        <Route path="profile" element={<ProfileSecurityPage />} />
      </Route>

      <Route path="*" element={<Navigate to="/dashboard" replace />} />
    </Routes>
  );
}
