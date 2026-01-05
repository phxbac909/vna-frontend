import { useEffect, useState, useCallback, useRef } from 'react';
import { useNavigate } from 'react-router-dom';

interface User {
  id: string;
  username: string;
  role: 'admin' | 'user';
  createdAt: string;
  sessionToken: string;
}

export default function DashboardPage() {
  const navigate = useNavigate();
  const [currentUser, setCurrentUser] = useState<User | null>(null);
  const [users, setUsers] = useState<User[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [success, setSuccess] = useState('');
  const [sessionValid, setSessionValid] = useState(true);
  const [showChangePasswordModal, setShowChangePasswordModal] = useState(false);
  const [passwordData, setPasswordData] = useState({
    currentPassword: '',
    newPassword: '',
    confirmPassword: ''
  });

  // Sử dụng useRef để quản lý interval
  const sessionCheckIntervalRef = useRef<NodeJS.Timeout | null>(null);
  const isCheckingRef = useRef<boolean>(false);

  // Hàm dừng interval
  const stopSessionCheck = useCallback(() => {
    if (sessionCheckIntervalRef.current) {
      console.log('🛑 [INTERVAL] Stopping session check');
      clearInterval(sessionCheckIntervalRef.current);
      sessionCheckIntervalRef.current = null;
    }
    isCheckingRef.current = false;
  }, []);

  // Hàm kiểm tra session - không có dependencies
  const checkSession = useCallback(async () => {
    // Kiểm tra trạng thái hiện tại
    if (!currentUser || !sessionValid || isCheckingRef.current) {
      if (!sessionValid) {
        stopSessionCheck();
      }
      return;
    }

    // Đánh dấu đang kiểm tra để tránh gọi đồng thời
    isCheckingRef.current = true;
    
    try {
      const response = await fetch(
        `http://localhost:3000/api/auth/session?username=${currentUser.username}`,
        {
          headers: {
            'x-username': currentUser.username,
            'x-session-token': currentUser.sessionToken
          }
        }
      );
      
      const data = await response.json();
      
      console.log('🔍 [SESSION CHECK]', data.code, data.valid, new Date().toISOString());
      
      if (!data.valid) {
        // Session không hợp lệ
        stopSessionCheck();
        setSessionValid(false);
        
        if (data.code === 'SESSION_REPLACED') {
          localStorage.removeItem('user');
          navigate('/login');
        } else if (data.code === 'SESSION_EXPIRED') {
          handleAutoLogout();
        }
      }
    } catch (error) {
      console.error('Check session error:', error);
    } finally {
      // Reset trạng thái kiểm tra
      isCheckingRef.current = false;
    }
  }, [currentUser, sessionValid, navigate, stopSessionCheck]);

  // Tự động logout khi hết session
  const handleAutoLogout = useCallback(() => {
    stopSessionCheck();
    
    if (currentUser) {
      fetch('http://localhost:3000/api/auth/logout', {
        method: 'POST',
        headers: { 
          'Content-Type': 'application/json',
          'x-username': currentUser.username,
          'x-session-token': currentUser.sessionToken
        },
        body: JSON.stringify({ username: currentUser.username })
      }).catch(console.error);
    }
    
    localStorage.removeItem('user');
    setSessionValid(false);
    navigate('/login');
  }, [currentUser, navigate, stopSessionCheck]);

  // Hàm xử lý logout thủ công
  const handleLogout = useCallback(async () => {
    stopSessionCheck();
    
    if (currentUser) {
      try {
        await fetch('http://localhost:3000/api/auth/logout', {
          method: 'POST',
          headers: { 
            'Content-Type': 'application/json',
            'x-username': currentUser.username,
            'x-session-token': currentUser.sessionToken
          },
          body: JSON.stringify({ username: currentUser.username })
        });
      } catch (error) {
        console.error('Logout error:', error);
      }
    }
    
    localStorage.removeItem('user');
    setSessionValid(false);
    navigate('/login');
  }, [currentUser, navigate, stopSessionCheck]);

  // Hàm fetch với auto logout khi 401
  const fetchWithAuth = useCallback(async (url: string, options: RequestInit = {}) => {
    if (!currentUser || !sessionValid) throw new Error('No user logged in or session invalid');
    
    const defaultOptions: RequestInit = {
      ...options,
      headers: {
        'x-username': currentUser.username,
        'x-session-token': currentUser.sessionToken,
        'Content-Type': 'application/json',
        ...options.headers,
      },
    };

    const response = await fetch(url, defaultOptions);
    
    if (response.status === 401) {
      const data = await response.json();
      
      if (data.code === 'SESSION_REPLACED') {
        localStorage.removeItem('user');
        setSessionValid(false);
        stopSessionCheck();
        navigate('/login');
        throw new Error('Session replaced');
      }
      
      if (data.code === 'SESSION_EXPIRED' || data.code === 'UNAUTHORIZED') {
        setSessionValid(false);
        stopSessionCheck();
        handleAutoLogout();
        throw new Error('Session expired');
      }
    }
    
    return response;
  }, [currentUser, sessionValid, navigate, handleAutoLogout, stopSessionCheck]);

  // Effect để load user data
  useEffect(() => {
    const userStr = localStorage.getItem('user');
    if (!userStr) {
      navigate('/login');
      return;
    }
    
    try {
      const userData = JSON.parse(userStr);
      setCurrentUser(userData);
    } catch (error) {
      console.error('Error parsing user data:', error);
      navigate('/login');
    } finally {
      setLoading(false);
    }
  }, [navigate]);

  // Setup session check interval
  useEffect(() => {
    // Cleanup trước khi setup mới
    stopSessionCheck();
    
    // Không thiết lập interval nếu không có user hoặc session không hợp lệ
    if (!currentUser || !sessionValid) {
      return;
    }

    console.log('⏰ [INTERVAL] Starting session check every 3 seconds');
    
    // Check ngay lần đầu (sau 500ms để tránh trùng với các request khác)
    const initialCheck = setTimeout(() => {
      checkSession();
    }, 500);
    
    // Sau đó check mỗi 3 giây
    const interval = setInterval(() => {
      checkSession();
    }, 3000); // 3 giây
    
    sessionCheckIntervalRef.current = interval;
    
    // Cleanup
    return () => {
      clearTimeout(initialCheck);
      clearInterval(interval);
      isCheckingRef.current = false;
    };
  }, [currentUser, sessionValid, checkSession, stopSessionCheck]);

  // Fetch users khi currentUser đã được set
  useEffect(() => {
    if (currentUser && currentUser.role === 'admin' && sessionValid) {
      fetchUsers();
    }
  }, [currentUser, sessionValid]);

  const fetchUsers = async () => {
    if (!currentUser || !sessionValid) return;
    
    try {
      const response = await fetchWithAuth('http://localhost:3000/api/users');
      const data = await response.json();
      
      if (data.success) {
        setUsers(data.data);
      } else {
        setError('Không thể tải danh sách người dùng');
      }
    } catch (err) {
      console.error('Fetch users error:', err);
      if (!(err instanceof Error && (err.message === 'Session expired' || err.message === 'Session replaced'))) {
        setError('Không thể kết nối đến server');
      }
    }
  };

  // ... (các hàm khác giữ nguyên từ handleChangePassword trở đi)

  // Rest of the component remains the same...
  // Các phần còn lại của component giữ nguyên như trước
  const handleChangePassword = async () => {
    if (passwordData.newPassword !== passwordData.confirmPassword) {
      setError('Mật khẩu mới không khớp');
      return;
    }

    if (!currentUser || !sessionValid) return;

    try {
      const response = await fetchWithAuth('http://localhost:3000/api/auth/change-password', {
        method: 'POST',
        body: JSON.stringify({
          userId: currentUser.id,
          currentPassword: passwordData.currentPassword,
          newPassword: passwordData.newPassword
        })
      });
      
      const data = await response.json();
      
      if (data.success) {
        setSuccess('Đổi mật khẩu thành công');
        setShowChangePasswordModal(false);
        setPasswordData({
          currentPassword: '',
          newPassword: '',
          confirmPassword: ''
        });
        setTimeout(() => setSuccess(''), 3000);
      } else {
        setError(data.message || 'Không thể đổi mật khẩu');
      }
    } catch (err) {
      console.error('Change password error:', err);
      // Không hiển thị lỗi nếu session đã hết hạn
      if (!(err instanceof Error && (err.message === 'Session expired' || err.message === 'Session replaced'))) {
        setError('Không thể kết nối đến server');
      }
    }
  };

  const handleDeleteUser = async (userId: string) => {
    if (!window.confirm('Bạn có chắc chắn muốn xóa người dùng này?')) {
      return;
    }

    if (!currentUser || !sessionValid) return;

    try {
      const response = await fetchWithAuth(`http://localhost:3000/api/users/${userId}`, {
        method: 'DELETE',
      });
      
      const data = await response.json();
      
      if (data.success) {
        setSuccess('Xóa người dùng thành công');
        setTimeout(() => setSuccess(''), 3000);
        fetchUsers(); // Refresh danh sách
        
        // Nếu xóa chính mình, đăng xuất
        if (userId === currentUser.id) {
          setTimeout(() => {
            handleLogout();
          }, 1000);
        }
      } else {
        setError(data.message || 'Không thể xóa người dùng');
      }
    } catch (err) {
      console.error('Delete user error:', err);
      // Không hiển thị lỗi nếu session đã hết hạn
      if (!(err instanceof Error && (err.message === 'Session expired' || err.message === 'Session replaced'))) {
        setError('Không thể kết nối đến server');
      }
    }
  };

  const handleDeleteCurrentAccount = () => {
    if (!currentUser || !sessionValid) return;
    
    if (window.confirm('Bạn có chắc chắn muốn xóa tài khoản của mình? Hành động này không thể hoàn tác!')) {
      handleDeleteUser(currentUser.id);
    }
  };

  if (loading) {
    return (
      <div className="min-h-screen flex items-center justify-center">
        <div className="animate-spin h-12 w-12 border-4 border-blue-500 border-t-transparent rounded-full"></div>
      </div>
    );
  }

  if (!currentUser) {
    return null;
  }

  if (!sessionValid) {
    return (
      <div className="min-h-screen flex items-center justify-center">
        <div className="text-center">
          <div className="text-4xl mb-4">⏰</div>
          <h1 className="text-2xl font-bold text-red-600 mb-2">Phiên làm việc đã hết hạn</h1>
          <p className="text-gray-600 mb-4">Đang chuyển hướng về trang đăng nhập...</p>
          <button
            onClick={() => navigate('/login')}
            className="px-4 py-2 bg-blue-500 text-white rounded hover:bg-blue-600"
          >
            Đi đến trang đăng nhập
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-gradient-to-br from-gray-50 via-gray-100 to-gray-200">
      {/* Header */}
      <header className="bg-white shadow-lg">
        <div className="container mx-auto px-4 py-4">
          <div className="flex items-center justify-between">
            <div className="flex items-center space-x-4">
              <h1 className="text-2xl font-bold text-gray-800">📊 Dashboard</h1>
              <span className={`px-3 py-1 rounded-full text-sm font-medium ${
                currentUser.role === 'admin' 
                  ? 'bg-purple-100 text-purple-800' 
                  : 'bg-blue-100 text-blue-800'
              }`}>
                {currentUser.role === 'admin' ? '👑 Quản trị viên' : '👤 Người dùng'}
              </span>
            </div>
            <div className="flex items-center space-x-4">
              <span className="text-gray-600">Xin chào, <strong>{currentUser.username}</strong></span>
              <button
                onClick={handleLogout}
                className="px-4 py-2 bg-red-500 text-white rounded-lg hover:bg-red-600 transition-colors"
              >
                Đăng xuất
              </button>
            </div>
          </div>
        </div>
      </header>

      <div className="container mx-auto px-4 py-8">
        {/* Thông báo */}
        {error && (
          <div className="mb-6 bg-red-50 border border-red-200 text-red-700 px-4 py-3 rounded-lg">
            {error}
            <button 
              onClick={() => setError('')}
              className="float-right font-bold"
            >
              ×
            </button>
          </div>
        )}
        {success && (
          <div className="mb-6 bg-green-50 border border-green-200 text-green-700 px-4 py-3 rounded-lg">
            {success}
            <button 
              onClick={() => setSuccess('')}
              className="float-right font-bold"
            >
              ×
            </button>
          </div>
        )}

        <div className="grid grid-cols-1 lg:grid-cols-3 gap-8">
          {/* Cột trái: Thông tin cá nhân */}
          <div className="lg:col-span-1 space-y-6">
            <div className="bg-white rounded-xl shadow-lg p-6">
              <h2 className="text-xl font-bold text-gray-800 mb-4">👤 Thông tin tài khoản</h2>
              <div className="space-y-3">
                <div>
                  <label className="text-sm text-gray-500">Username</label>
                  <p className="font-medium">{currentUser.username}</p>
                </div>
                <div>
                  <label className="text-sm text-gray-500">Role</label>
                  <p className="font-medium capitalize">{currentUser.role}</p>
                </div>
                <div>
                  <label className="text-sm text-gray-500">ID</label>
                  <p className="font-medium">{currentUser.id}</p>
                </div>
                <div>
                  <label className="text-sm text-gray-500">Ngày tạo</label>
                  <p className="font-medium">
                    {new Date(currentUser.createdAt).toLocaleDateString('vi-VN')}
                  </p>
                </div>
              </div>
            </div>

            {/* Các hành động */}
            <div className="bg-white rounded-xl shadow-lg p-6">
              <h2 className="text-xl font-bold text-gray-800 mb-4">⚡ Hành động</h2>
              <div className="space-y-3">
                <button
                  onClick={() => setShowChangePasswordModal(true)}
                  className="w-full px-4 py-3 bg-blue-500 text-white rounded-lg hover:bg-blue-600 transition-colors"
                >
                  🔐 Đổi mật khẩu
                </button>
                <button
                  onClick={handleDeleteCurrentAccount}
                  className="w-full px-4 py-3 bg-red-500 text-white rounded-lg hover:bg-red-600 transition-colors"
                >
                  🗑️ Xóa tài khoản của tôi
                </button>
              </div>
            </div>
          </div>

          {/* Cột phải: Danh sách users (chỉ admin) */}
          {currentUser.role === 'admin' && (
            <div className="lg:col-span-2">
              <div className="bg-white rounded-xl shadow-lg p-6">
                <div className="flex items-center justify-between mb-6">
                  <h2 className="text-xl font-bold text-gray-800">👥 Danh sách người dùng</h2>
                  <button
                    onClick={fetchUsers}
                    className="px-4 py-2 bg-green-500 text-white rounded-lg hover:bg-green-600 transition-colors"
                  >
                    🔄 Refresh
                  </button>
                </div>

                <div className="overflow-x-auto">
                  <table className="min-w-full divide-y divide-gray-200">
                    <thead>
                      <tr className="bg-gray-50">
                        <th className="px-4 py-3 text-left text-xs font-medium text-gray-500 uppercase tracking-wider">
                          ID
                        </th>
                        <th className="px-4 py-3 text-left text-xs font-medium text-gray-500 uppercase tracking-wider">
                          Username
                        </th>
                        <th className="px-4 py-3 text-left text-xs font-medium text-gray-500 uppercase tracking-wider">
                          Role
                        </th>
                        <th className="px-4 py-3 text-left text-xs font-medium text-gray-500 uppercase tracking-wider">
                          Ngày tạo
                        </th>
                        <th className="px-4 py-3 text-left text-xs font-medium text-gray-500 uppercase tracking-wider">
                          Hành động
                        </th>
                      </tr>
                    </thead>
                    <tbody className="bg-white divide-y divide-gray-200">
                      {users.map((user) => (
                        <tr key={user.id} className="hover:bg-gray-50">
                          <td className="px-4 py-3 text-sm text-gray-900">{user.id}</td>
                          <td className="px-4 py-3 text-sm font-medium text-gray-900">
                            {user.username}
                            {user.id === currentUser.id && ' (Bạn)'}
                          </td>
                          <td className="px-4 py-3">
                            <span className={`px-2 py-1 text-xs rounded-full ${
                              user.role === 'admin'
                                ? 'bg-purple-100 text-purple-800'
                                : 'bg-blue-100 text-blue-800'
                            }`}>
                              {user.role}
                            </span>
                          </td>
                          <td className="px-4 py-3 text-sm text-gray-500">
                            {new Date(user.createdAt).toLocaleDateString('vi-VN')}
                          </td>
                          <td className="px-4 py-3 text-sm">
                            {user.id !== currentUser.id ? (
                              <button
                                onClick={() => handleDeleteUser(user.id)}
                                className="px-3 py-1 bg-red-500 text-white rounded hover:bg-red-600 text-sm"
                              >
                                Xóa
                              </button>
                            ) : (
                              <span className="text-gray-400">Tài khoản hiện tại</span>
                            )}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>

                {users.length === 0 && (
                  <div className="text-center py-8 text-gray-500">
                    Không có người dùng nào
                  </div>
                )}
              </div>
            </div>
          )}

          {/* Nếu là user thường */}
          {currentUser.role === 'user' && (
            <div className="lg:col-span-2">
              <div className="bg-white rounded-xl shadow-lg p-6">
                <h2 className="text-xl font-bold text-gray-800 mb-4">ℹ️ Thông báo</h2>
                <div className="bg-blue-50 border border-blue-200 rounded-lg p-4">
                  <p className="text-blue-800">
                    Bạn đang đăng nhập với quyền người dùng thường. 
                    Chỉ có quản trị viên mới có thể xem danh sách người dùng.
                  </p>
                </div>
              </div>
            </div>
          )}
        </div>
      </div>

      {/* Modal đổi mật khẩu */}
      {showChangePasswordModal && (
        <div className="fixed inset-0 bg-black bg-opacity-50 flex items-center justify-center p-4 z-50">
          <div className="bg-white rounded-xl shadow-2xl max-w-md w-full p-6">
            <h3 className="text-xl font-bold text-gray-800 mb-4">🔐 Đổi mật khẩu</h3>
            
            <div className="space-y-4">
              <div>
                <label className="block text-sm font-medium text-gray-700 mb-1">
                  Mật khẩu hiện tại
                </label>
                <input
                  type="password"
                  value={passwordData.currentPassword}
                  onChange={(e) => setPasswordData({...passwordData, currentPassword: e.target.value})}
                  className="w-full px-3 py-2 border border-gray-300 rounded-lg focus:ring-2 focus:ring-blue-500 focus:border-blue-500"
                  placeholder="Nhập mật khẩu hiện tại"
                />
              </div>
              
              <div>
                <label className="block text-sm font-medium text-gray-700 mb-1">
                  Mật khẩu mới
                </label>
                <input
                  type="password"
                  value={passwordData.newPassword}
                  onChange={(e) => setPasswordData({...passwordData, newPassword: e.target.value})}
                  className="w-full px-3 py-2 border border-gray-300 rounded-lg focus:ring-2 focus:ring-blue-500 focus:border-blue-500"
                  placeholder="Nhập mật khẩu mới"
                />
              </div>
              
              <div>
                <label className="block text-sm font-medium text-gray-700 mb-1">
                  Xác nhận mật khẩu mới
                </label>
                <input
                  type="password"
                  value={passwordData.confirmPassword}
                  onChange={(e) => setPasswordData({...passwordData, confirmPassword: e.target.value})}
                  className="w-full px-3 py-2 border border-gray-300 rounded-lg focus:ring-2 focus:ring-blue-500 focus:border-blue-500"
                  placeholder="Nhập lại mật khẩu mới"
                />
              </div>
            </div>

            <div className="flex justify-end space-x-3 mt-6">
              <button
                onClick={() => {
                  setShowChangePasswordModal(false);
                  setPasswordData({
                    currentPassword: '',
                    newPassword: '',
                    confirmPassword: ''
                  });
                }}
                className="px-4 py-2 border border-gray-300 text-gray-700 rounded-lg hover:bg-gray-50"
              >
                Hủy
              </button>
              <button
                onClick={handleChangePassword}
                className="px-4 py-2 bg-blue-500 text-white rounded-lg hover:bg-blue-600"
              >
                Đổi mật khẩu
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Footer */}
      <footer className="mt-8 border-t border-gray-200 py-6">
        <div className="container mx-auto px-4 text-center text-gray-500">
          <p>Hệ thống quản lý người dùng • © 2024</p>
          <p className="text-sm mt-2">Phiên bản: 1.0.0</p>
        </div>
      </footer>
    </div>
  );
}