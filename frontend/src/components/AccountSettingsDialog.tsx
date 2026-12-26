import { useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { useNavigate } from "react-router-dom";
import streamSaver from "streamsaver";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription } from "./ui/dialog";
import { Button } from "./ui/button";
import { Input } from "./ui/input";
import { Label } from "./ui/label";
import { Separator } from "./ui/separator";
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle, AlertDialogTrigger } from "./ui/alert-dialog";
import { toast } from "sonner";
import { API_V1_URL } from "../config/api";
import { useAuth } from "../contexts/AuthContext";
import { useLoginMethods } from "../hooks/useLoginMethods";
import { useRecordingLossConfirm } from "../hooks/useRecordingLossConfirm";
import { authFetch } from "../utils/authFetch";
import { InitialPasswordSection } from "./InitialPasswordSection";

/**
 * Spec#20: アカウント設定ダイアログ
 */

interface AccountSettingsDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  currentEmail: string;
  /** Spec#163: 開いたときに、パスワードの設定の欄を選んだ状態にするか */
  shouldFocusPassword?: boolean;
  /** Spec#163: 初めてパスワードを設定し、ログアウトしたあとに呼ぶ */
  onInitialPasswordSet?: () => void;
}

/** Content-Disposition ヘッダーから filename を抽出する。失敗時は null。 */
function extractFilename(disposition: string): string | null {
  const match = /filename\s*=\s*"?([^";]+)"?/i.exec(disposition);
  return match ? match[1].trim() : null;
}

/** バイト数を人間可読な単位（KB/MB/GB）にフォーマットする。 */
function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`;
}

export function AccountSettingsDialog({
  open,
  onOpenChange,
  currentEmail,
  shouldFocusPassword = false,
  onInitialPasswordSet,
}: Readonly<AccountSettingsDialogProps>) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const { getAuthToken, logout } = useAuth();
  const loginMethods = useLoginMethods();
  const { confirmRecordingLoss, recordingLossDialog } = useRecordingLossConfirm();
  const oauthProviders = loginMethods?.oauthProviders ?? [];
  const isAppleOnly = oauthProviders.length === 1 && oauthProviders[0] === "APPLE";

  // メールアドレス変更
  const [newEmail, setNewEmail] = useState("");
  const [emailPassword, setEmailPassword] = useState("");
  const [isEmailLoading, setIsEmailLoading] = useState(false);

  // パスワード変更
  const [currentPassword, setCurrentPassword] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [isPasswordLoading, setIsPasswordLoading] = useState(false);

  // アカウント削除
  const [deletePassword, setDeletePassword] = useState("");
  const [isDeleteLoading, setIsDeleteLoading] = useState(false);
  const [isAlertOpen, setIsAlertOpen] = useState(false);
  const [isDeletionComplete, setIsDeletionComplete] = useState(false);

  // Spec#108: データエクスポート
  const [exportPassword, setExportPassword] = useState("");
  const [isExporting, setIsExporting] = useState(false);
  const [receivedBytes, setReceivedBytes] = useState(0);
  const exportAbortRef = useRef<AbortController | null>(null);

  // メールアドレス変更処理
  const handleEmailChange = async () => {
    if (!newEmail || !emailPassword) {
      toast.error(t('settings.fillAllFields'));
      return;
    }
    // 確認のリンクを押すとログアウトになり、位置の記録も消えるので、申し込むときに確かめる
    if (!(await confirmRecordingLoss())) return;

    setIsEmailLoading(true);
    try {
      if (!getAuthToken()) {
        toast.error(t('settings.loginRequired'));
        return;
      }

      const response = await authFetch(
        `${API_V1_URL}/users/me/email`,
        {
          method: "PUT",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            new_email: newEmail,
            current_password: emailPassword,
          }),
        }
      );

      if (response.ok) {
        toast.success(t('settings.emailConfirmSent'), { duration: 8000 });
        setNewEmail("");
        setEmailPassword("");
      } else if (response.status === 401) {
        toast.error(t('settings.wrongPassword'));
      } else if (response.status === 409) {
        toast.error(t('settings.emailAlreadyUsed'));
      } else if (response.status === 400) {
        toast.error(t('settings.invalidEmailFormat'));
      } else {
        toast.error(t('settings.emailChangeFailed'));
      }
    } catch {
      toast.error(t('settings.emailChangeFailed'));
    } finally {
      setIsEmailLoading(false);
    }
  };

  // パスワード変更処理
  const handlePasswordChange = async () => {
    if (!currentPassword || !newPassword || !confirmPassword) {
      toast.error(t('settings.fillAllFields'));
      return;
    }

    if (newPassword !== confirmPassword) {
      toast.error(t('settings.passwordMismatch'));
      return;
    }

    // Spec#21: パスワードバリデーション統一
    if (!/^(?=.*[a-z])(?=.*[A-Z])(?=.*\d)[A-Za-z0-9]{8,20}$/.test(newPassword)) {
      toast.error(t('settings.passwordFormatError'));
      return;
    }
    if (!(await confirmRecordingLoss())) return;

    setIsPasswordLoading(true);
    try {
      if (!getAuthToken()) {
        toast.error(t('settings.loginRequired'));
        return;
      }

      const response = await authFetch(
        `${API_V1_URL}/users/me/password`,
        {
          method: "PUT",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            current_password: currentPassword,
            new_password: newPassword,
            new_password_confirm: confirmPassword,
          }),
        }
      );

      if (response.ok) {
        toast.success(t('settings.passwordChanged'));
        setCurrentPassword("");
        setNewPassword("");
        setConfirmPassword("");
      } else if (response.status === 401) {
        toast.error(t('settings.currentPasswordWrong'));
      } else if (response.status === 400) {
        // Spec#93: 400 は入力チェックエラー（VALIDATION_ERROR）。message は日本語固定のため出さない。
        // フィールド別に出したくなったら、errors[] を ApiError.getFieldErrorMessage と同じ形で拾える
        toast.error(t('settings.passwordInvalidFormat'));
      } else {
        toast.error(t('settings.passwordChangeFailed'));
      }
    } catch {
      toast.error(t('settings.passwordChangeFailed'));
    } finally {
      setIsPasswordLoading(false);
    }
  };

  // Spec#163: 設定するとサーバーがすべての端末のログインを無効にするので、この端末もログアウトする
  const handleInitialPasswordSet = () => {
    toast.success(t('settings.passwordSet'), { duration: 8000 });
    logout();
    onOpenChange(false);
    onInitialPasswordSet?.();
  };

  // アカウント削除処理
  const handleAccountDelete = async () => {
    if (!deletePassword) {
      toast.error(t('settings.enterPassword'));
      return;
    }

    setIsDeleteLoading(true);
    try {
      if (!getAuthToken()) {
        toast.error(t('settings.loginRequired'));
        return;
      }

      const response = await authFetch(
        `${API_V1_URL}/users/me`,
        {
          method: "DELETE",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            password: deletePassword,
          }),
        }
      );

      if (response.status === 204) {
        // Spec#72: 退会完了メッセージを表示
        setIsDeletionComplete(true);
      } else if (response.status === 401) {
        toast.error(t('settings.wrongPassword'));
        setIsAlertOpen(false);
      } else {
        toast.error(t('settings.deleteFailed'));
        setIsAlertOpen(false);
      }
    } catch {
      toast.error(t('settings.deleteFailed'));
      setIsAlertOpen(false);
    } finally {
      setIsDeleteLoading(false);
    }
  };

  // Spec#108: データエクスポート処理
  const handleDataExport = async () => {
    if (!exportPassword) {
      toast.error(t('settings.exportPasswordRequired'));
      return;
    }
    if (!getAuthToken()) {
      toast.error(t('settings.loginRequired'));
      return;
    }

    const controller = new AbortController();
    exportAbortRef.current = controller;
    setIsExporting(true);
    setReceivedBytes(0);

    try {
      const response = await authFetch(`${API_V1_URL}/users/me/export`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ password: exportPassword }),
        signal: controller.signal,
      });

      if (response.status === 401) {
        toast.error(t('settings.exportPasswordIncorrect'));
        return;
      }
      if (response.status === 409) {
        toast.error(t('settings.exportInProgressMessage'));
        return;
      }
      if (response.status === 429) {
        const retryAfterSec = parseInt(response.headers.get('Retry-After') ?? '0', 10);
        const nextDate = new Date(Date.now() + retryAfterSec * 1000);
        toast.error(t('settings.exportRateLimited', { date: nextDate.toLocaleString() }));
        return;
      }
      if (!response.ok) {
        toast.error(t('settings.exportFailed'));
        return;
      }
      if (!response.body) {
        toast.error(t('settings.exportFailed'));
        return;
      }

      // Content-Disposition から filename を抽出（無ければデフォルト名）
      const disposition = response.headers.get('Content-Disposition') ?? '';
      const filename = extractFilename(disposition) ?? `photlas-export-${Date.now()}.zip`;

      const fileStream = streamSaver.createWriteStream(filename);
      const writer = fileStream.getWriter();
      const reader = response.body.getReader();

      // Streams API でチャンクを逐次受信し、streamsaver の書き込みストリームへ流す
      let total = 0;
      try {
        // eslint-disable-next-line no-constant-condition
        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          if (value) {
            total += value.byteLength;
            setReceivedBytes(total);
            await writer.write(value);
          }
        }
        await writer.close();
        toast.success(t('settings.exportSuccess'));
        setExportPassword("");
      } catch (e) {
        if (controller.signal.aborted) {
          await writer.abort();
          toast.info(t('settings.exportCancelled'));
        } else {
          await writer.abort();
          toast.error(t('settings.exportFailed'));
          throw e;
        }
      }
    } catch (e) {
      // 既にキャンセルメッセージは表示済みなので、重複表示しない
      if (!controller.signal.aborted) {
        toast.error(t('settings.exportFailed'));
      }
    } finally {
      setIsExporting(false);
      exportAbortRef.current = null;
    }
  };

  const handleCancelExport = () => {
    exportAbortRef.current?.abort();
  };

  return (
    <Dialog open={open} onOpenChange={isDeletionComplete ? undefined : onOpenChange}>
      <DialogContent className="max-h-[80vh]" style={{ display: 'flex', flexDirection: 'column', padding: 0, overflow: 'hidden', maxHeight: '80dvh' }}>
        {isDeletionComplete ? (
          <>
            {/* Fixed header */}
            <div className="px-6 pt-6 pb-2 shrink-0">
              <DialogHeader>
                <DialogTitle>{t('settings.deleteCompleteTitle')}</DialogTitle>
                <DialogDescription className="sr-only">
                  {t('settings.deleteCompleteDescription')}
                </DialogDescription>
              </DialogHeader>
            </div>
            {/* Scrollable content */}
            <div className="overflow-y-auto flex-1 px-6 pb-6">
            <div className="space-y-4 mt-4 text-center">
              <p className="text-sm text-gray-700">
                {t('settings.deleteCompleteMessage1')}
              </p>
              <p className="text-sm text-gray-700">
                {t('settings.deleteCompleteMessage2')}
              </p>
              <Button
                className="w-full mt-4"
                onClick={() => {
                  logout();
                  navigate("/");
                  onOpenChange(false);
                }}
              >
                {t('common.close')}
              </Button>
            </div>
            </div>
          </>
        ) : (
          <>
        {/* Fixed header */}
        <div className="px-6 pt-6 pb-2 shrink-0">
          <DialogHeader>
            <DialogTitle>{t('settings.title')}</DialogTitle>
            <DialogDescription className="sr-only">
              {t('settings.description')}
            </DialogDescription>
          </DialogHeader>
        </div>

        {/* Scrollable content */}
        <div className="overflow-y-auto flex-1 px-6 pb-6">
        <div className="space-y-6 mt-4">
          {/* メールアドレス変更 */}
          <div className="space-y-4">
            <h3 className="font-medium">{t('settings.changeEmail')}</h3>
            <div className="space-y-4 mt-5">
              <div>
                <Label htmlFor="current-email">{t('settings.currentEmail')}</Label>
                <Input
                  id="current-email"
                  type="email"
                  value={currentEmail}
                  disabled
                  className="mt-2"
                />
              </div>
              <div>
                <Label htmlFor="new-email">{t('settings.newEmail')}</Label>
                <Input
                  id="new-email"
                  type="email"
                  placeholder={t('settings.newEmailPlaceholder')}
                  className="mt-2"
                  value={newEmail}
                  onChange={(e) => setNewEmail(e.target.value)}
                />
              </div>
              <div>
                <Label htmlFor="email-password">{t('settings.passwordLabel')}</Label>
                <Input
                  id="email-password"
                  type="password"
                  placeholder={t('settings.currentPasswordPlaceholder')}
                  className="mt-2"
                  value={emailPassword}
                  onChange={(e) => setEmailPassword(e.target.value)}
                  maxLength={20}
                />
              </div>
              <Button
                className="w-full mt-2"
                onClick={handleEmailChange}
                disabled={isEmailLoading || !newEmail || !emailPassword}
              >
                {isEmailLoading ? t('settings.changing') : t('settings.changeEmailButton')}
              </Button>
            </div>
          </div>

          <Separator />

          {/* パスワードの設定（まだない人）・変更（ある人と、調べられなかったとき） */}
          {loginMethods?.hasPassword === false ? (
            <InitialPasswordSection
              loginEmail={currentEmail}
              isAppleOnly={isAppleOnly}
              shouldFocus={shouldFocusPassword}
              onPasswordSet={handleInitialPasswordSet}
            />
          ) : (
            <div className="space-y-4">
              <h3 className="font-medium">{t('settings.changePassword')}</h3>
              <div className="space-y-4 mt-5">
                <div>
                  <Label htmlFor="current-password">{t('settings.currentPassword')}</Label>
                  <Input
                    id="current-password"
                    type="password"
                    className="mt-2"
                    value={currentPassword}
                    onChange={(e) => setCurrentPassword(e.target.value)}
                    maxLength={20}
                  />
                </div>
                <div>
                  <Label htmlFor="new-password">{t('settings.newPassword')}</Label>
                  <Input
                    id="new-password"
                    type="password"
                    className="mt-2"
                    value={newPassword}
                    onChange={(e) => setNewPassword(e.target.value)}
                    maxLength={20}
                  />
                </div>
                <div>
                  <Label htmlFor="confirm-password">{t('settings.newPasswordConfirm')}</Label>
                  <Input
                    id="confirm-password"
                    type="password"
                    className="mt-2"
                    value={confirmPassword}
                    onChange={(e) => setConfirmPassword(e.target.value)}
                    maxLength={20}
                  />
                </div>
                <Button
                  className="w-full mt-2"
                  onClick={handlePasswordChange}
                  disabled={isPasswordLoading || !currentPassword || !newPassword || !confirmPassword}
                >
                  {isPasswordLoading ? t('settings.changing') : t('settings.changePasswordButton')}
                </Button>
              </div>
            </div>
          )}

          <Separator />

          {/* プラン確認 */}
          <div className="space-y-3">
            <h3>{t('settings.plan')}</h3>
            <div className="p-4 border rounded-lg">
              <p className="text-sm text-gray-500">{t('settings.currentPlan')}</p>
              <p>{t('settings.freePlan')}</p>
            </div>
            <Button variant="outline" className="w-full" disabled>
              {t('settings.upgradePlan')}
            </Button>
          </div>

          <Separator />

          {/* Spec#108: データのエクスポート */}
          <div className="space-y-3">
            <h3 className="font-medium">{t('settings.exportData')}</h3>
            <p className="text-sm text-gray-500">
              {t('settings.exportDescription')}
            </p>
            <div className="space-y-3">
              <div>
                <Label htmlFor="export-password">{t('settings.exportPasswordLabel')}</Label>
                <Input
                  id="export-password"
                  type="password"
                  placeholder={t('settings.exportPasswordPlaceholder')}
                  className="mt-2"
                  value={exportPassword}
                  onChange={(e) => setExportPassword(e.target.value)}
                  disabled={isExporting}
                  maxLength={20}
                />
              </div>
              {!isExporting ? (
                <Button
                  className="w-full"
                  onClick={handleDataExport}
                >
                  {t('settings.exportButton')}
                </Button>
              ) : (
                <div className="space-y-2">
                  <p className="text-sm text-gray-600">
                    {t('settings.exportReceiving', { size: formatBytes(receivedBytes) })}
                  </p>
                  <Button
                    variant="outline"
                    className="w-full"
                    onClick={handleCancelExport}
                  >
                    {t('settings.exportCancel')}
                  </Button>
                </div>
              )}
            </div>
          </div>

          <Separator />

          {/* アカウント削除 */}
          <div className="space-y-3 pt-2.5">
            <h3 className="text-red-600">{t('settings.deleteAccount')}</h3>
            <p className="text-sm text-gray-500">
              {t('settings.deleteWarning')}
            </p>
            <AlertDialog open={isAlertOpen} onOpenChange={setIsAlertOpen}>
              <AlertDialogTrigger asChild>
                <Button variant="destructive" className="w-full">
                  {t('settings.deleteButton')}
                </Button>
              </AlertDialogTrigger>
              <AlertDialogContent>
                <AlertDialogHeader>
                  <AlertDialogTitle>{t('settings.deleteConfirmTitle')}</AlertDialogTitle>
                  <AlertDialogDescription>
                    {t('settings.deleteConfirmDescription')}
                  </AlertDialogDescription>
                </AlertDialogHeader>
                <div className="my-4">
                  <Label htmlFor="delete-password">{t('settings.enterPasswordConfirm')}</Label>
                  <Input
                    id="delete-password"
                    type="password"
                    placeholder={t('settings.enterPassword')}
                    className="mt-2"
                    value={deletePassword}
                    onChange={(e) => setDeletePassword(e.target.value)}
                    maxLength={20}
                  />
                </div>
                <AlertDialogFooter>
                  <AlertDialogCancel onClick={() => setDeletePassword("")}>
                    {t('common.cancel')}
                  </AlertDialogCancel>
                  <AlertDialogAction
                    className="bg-red-600 hover:bg-red-700"
                    onClick={handleAccountDelete}
                    disabled={isDeleteLoading}
                  >
                    {isDeleteLoading ? t('settings.deleting') : t('settings.deleteAction')}
                  </AlertDialogAction>
                </AlertDialogFooter>
              </AlertDialogContent>
            </AlertDialog>
          </div>
        </div>
        </div>
          </>
        )}
        {recordingLossDialog}
      </DialogContent>
    </Dialog>
  );
}
