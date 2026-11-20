import { Navigate, Route, Routes } from 'react-router';
import { StaffShell } from '../../layouts/StaffShell.js';
import { StaffAuthProvider } from './StaffAuthContext.js';
import { StaffAvailabilityPage } from './StaffAvailabilityPage.js';
import { StaffDashboardPage } from './StaffDashboardPage.js';
import { StaffLoginPage } from './StaffLoginPage.js';
import { StaffMenuPage } from './StaffMenuPage.js';
import { StaffOrdersPage } from './StaffOrdersPage.js';
import { StaffSettingsPage } from './StaffSettingsPage.js';
import { StaffUsersPage } from './StaffUsersPage.js';

export function StaffPortalRoutes() {
  return (
    <StaffAuthProvider>
      <Routes>
        <Route path="login" element={<StaffLoginPage />} />
        <Route element={<StaffShell />}>
          <Route index element={<Navigate to="dashboard" replace />} />
          <Route path="dashboard" element={<StaffDashboardPage />} />
          <Route path="orders" element={<StaffOrdersPage />} />
          <Route path="availability" element={<StaffAvailabilityPage />} />
          <Route path="menu" element={<StaffMenuPage />} />
          <Route path="users" element={<StaffUsersPage />} />
          <Route path="settings" element={<StaffSettingsPage />} />
        </Route>
      </Routes>
    </StaffAuthProvider>
  );
}
