"""DNS Fixer Pro — a Windows-only, confirmation-driven DNS diagnostics GUI."""
from __future__ import annotations

import argparse
import base64
import ctypes
import ipaddress
import json
import logging
import os
import subprocess
import sys
import tempfile
import time
from pathlib import Path
from typing import Any

from PySide6 import QtCore, QtGui, QtWidgets

from dnsfixer_core import (
    AdapterInfo,
    app_data_dir,
    collect_diagnostics,
    configure_logging,
    detect_adapters,
    format_repair_outcome,
    format_report,
    is_admin,
    run_elevated_helper,
    run_repair_task,
)

APP_TITLE = "DNS Fixer Pro"


def _parse_helper_args(argv: list[str]) -> argparse.Namespace:
    parser = argparse.ArgumentParser(add_help=False)
    parser.add_argument("--elevated-task")
    parser.add_argument("--elevated-data")
    parser.add_argument("--result-file")
    return parser.parse_args(argv)


def _run_helper_if_requested(argv: list[str]) -> bool:
    args = _parse_helper_args(argv)
    if not args.elevated_task:
        return False
    configure_logging()
    if not args.elevated_data or not args.result_file:
        return True
    exit_code = run_elevated_helper(args.elevated_task, args.elevated_data, args.result_file)
    raise SystemExit(exit_code)


class DiagnosisWorker(QtCore.QThread):
    progress = QtCore.Signal(str)
    completed = QtCore.Signal(dict)
    failed = QtCore.Signal(str)

    def __init__(self, alias: str | None = None) -> None:
        super().__init__()
        self.alias = alias

    def run(self) -> None:
        try:
            report = collect_diagnostics(self.alias, self.progress.emit)
            self.completed.emit(report)
        except Exception as exc:  # keep the UI alive and show the diagnostic failure
            logging.exception("Diagnosis worker failed")
            self.failed.emit(str(exc))


class RepairWorker(QtCore.QThread):
    completed = QtCore.Signal(dict)
    failed = QtCore.Signal(str)

    def __init__(self, task: str, alias: str, dns_servers: list[str]) -> None:
        super().__init__()
        self.task = task
        self.alias = alias
        self.dns_servers = dns_servers

    def run(self) -> None:
        try:
            self.completed.emit(run_repair_task(self.task, self.alias, self.dns_servers))
        except Exception as exc:
            logging.exception("Repair worker failed")
            self.failed.emit(str(exc))


class RepairDialog(QtWidgets.QDialog):
    repair_requested = QtCore.Signal(str, list)

    def __init__(self, alias: str, parent: QtWidgets.QWidget | None = None) -> None:
        super().__init__(parent)
        self.alias = alias
        self.setWindowTitle("Repair Network")
        self.setMinimumWidth(540)
        layout = QtWidgets.QVBoxLayout(self)
        intro = QtWidgets.QLabel(
            f"Repairs target only the selected adapter: <b>{alias}</b>. "
            "Every repair asks for a second confirmation. Administrator elevation is requested only when needed."
        )
        intro.setWordWrap(True)
        layout.addWidget(intro)

        self._add_action(layout, "Flush DNS cache", "flush_dns", "Clears cached DNS answers. Does not change adapter settings.")
        self._add_action(layout, "Renew DHCP lease", "renew_dhcp", "Requests the network's DHCP settings again; connectivity may pause briefly.")
        self._add_action(layout, "Restore Automatic DHCP / DNS", "automatic_dhcp_dns", "Sets IPv4 addressing to DHCP and resets DNS to the interface's automatic DNS configuration. Current settings are backed up where possible.")

        custom = QtWidgets.QGroupBox("Set custom IPv4 DNS servers")
        custom_layout = QtWidgets.QVBoxLayout(custom)
        custom_note = QtWidgets.QLabel("Use only resolvers permitted by your network administrator. This changes resolver addresses on the selected adapter.")
        custom_note.setWordWrap(True)
        custom_layout.addWidget(custom_note)
        self.dns_input = QtWidgets.QLineEdit()
        self.dns_input.setPlaceholderText("e.g. 1.1.1.1, 1.0.0.1")
        custom_layout.addWidget(self.dns_input)
        apply_dns = QtWidgets.QPushButton("Review and set custom DNS…")
        apply_dns.clicked.connect(self._custom_dns)
        custom_layout.addWidget(apply_dns)
        layout.addWidget(custom)

        advanced = QtWidgets.QGroupBox("Advanced resets")
        advanced_layout = QtWidgets.QVBoxLayout(advanced)
        self._add_action(advanced_layout, "Reset Winsock catalog", "reset_winsock", "System-level change. Network apps may need a restart; Windows restart may be required.")
        self._add_action(advanced_layout, "Reset TCP/IP stack", "reset_tcpip", "High impact. Resets TCP/IP settings and usually requires a Windows restart. Use only when evidence supports it.")
        layout.addWidget(advanced)

        footer = QtWidgets.QLabel("DNS Fixer Pro never disables Windows Firewall or changes VPN/security policy.")
        footer.setWordWrap(True)
        layout.addWidget(footer)
        close = QtWidgets.QPushButton("Close")
        close.clicked.connect(self.reject)
        layout.addWidget(close, alignment=QtCore.Qt.AlignmentFlag.AlignRight)

    def _add_action(self, layout: QtWidgets.QLayout, label: str, task: str, detail: str) -> None:
        row = QtWidgets.QHBoxLayout()
        button = QtWidgets.QPushButton(label)
        button.clicked.connect(lambda _checked=False, task_name=task: self._request_and_close(task_name, []))
        text = QtWidgets.QLabel(detail)
        text.setWordWrap(True)
        row.addWidget(button, 0)
        row.addWidget(text, 1)
        layout.addLayout(row)

    def _request_and_close(self, task: str, dns_servers: list[str]) -> None:
        self.repair_requested.emit(task, dns_servers)
        self.accept()

    def _custom_dns(self) -> None:
        values = [part.strip() for part in self.dns_input.text().split(",") if part.strip()]
        self._request_and_close("custom_dns", values)


class MainWindow(QtWidgets.QMainWindow):
    def __init__(self) -> None:
        super().__init__()
        self.setWindowTitle(APP_TITLE)
        self.setMinimumSize(980, 720)
        self.resize(1180, 850)
        self._dark = True
        self._adapters: list[AdapterInfo] = []
        self._report: dict[str, Any] | None = None
        self._worker: DiagnosisWorker | RepairWorker | None = None
        self._pending_result: Path | None = None
        self._pending_deadline = 0.0
        self._poll_timer = QtCore.QTimer(self)
        self._poll_timer.setInterval(500)
        self._poll_timer.timeout.connect(self._poll_elevated_result)
        self._build_ui()
        self._apply_theme()
        self.refresh_adapters()

    def _build_ui(self) -> None:
        central = QtWidgets.QWidget()
        root = QtWidgets.QVBoxLayout(central)
        root.setContentsMargins(22, 20, 22, 20)
        root.setSpacing(14)

        header = QtWidgets.QHBoxLayout()
        brand = QtWidgets.QVBoxLayout()
        title = QtWidgets.QLabel("DNS Fixer Pro")
        title.setObjectName("title")
        subtitle = QtWidgets.QLabel("Diagnose Windows DNS and connectivity — repairs are always user-confirmed.")
        subtitle.setObjectName("subtitle")
        brand.addWidget(title)
        brand.addWidget(subtitle)
        header.addLayout(brand, 1)
        self.theme_button = QtWidgets.QPushButton("☀ Light mode")
        self.theme_button.clicked.connect(self._toggle_theme)
        header.addWidget(self.theme_button)
        root.addLayout(header)

        self.banner = QtWidgets.QLabel("Choose an adapter, then run Safe Diagnosis.")
        self.banner.setObjectName("banner")
        self.banner.setWordWrap(True)
        root.addWidget(self.banner)

        adapter_row = QtWidgets.QHBoxLayout()
        adapter_row.addWidget(QtWidgets.QLabel("Network adapter"))
        self.adapter_combo = QtWidgets.QComboBox()
        self.adapter_combo.currentIndexChanged.connect(self._adapter_changed)
        adapter_row.addWidget(self.adapter_combo, 1)
        self.refresh_button = QtWidgets.QPushButton("Refresh adapters")
        self.refresh_button.clicked.connect(self.refresh_adapters)
        adapter_row.addWidget(self.refresh_button)
        self.admin_label = QtWidgets.QLabel("Administrator" if is_admin() else "Standard user · UAC only for repairs")
        self.admin_label.setObjectName("adminLabel")
        adapter_row.addWidget(self.admin_label)
        root.addLayout(adapter_row)

        self.metric_widgets: dict[str, QtWidgets.QLabel] = {}
        metrics = QtWidgets.QGridLayout()
        metrics.setHorizontalSpacing(10)
        for i, (key, label) in enumerate((("ipv4", "IPv4 address"), ("gateway", "Default gateway"), ("dhcp", "DHCP"), ("dns", "DNS servers"))):
            card = QtWidgets.QFrame()
            card.setObjectName("metricCard")
            box = QtWidgets.QVBoxLayout(card)
            caption = QtWidgets.QLabel(label.upper())
            caption.setObjectName("metricCaption")
            value = QtWidgets.QLabel("—")
            value.setObjectName("metricValue")
            value.setWordWrap(True)
            box.addWidget(caption)
            box.addWidget(value)
            metrics.addWidget(card, 0, i)
            self.metric_widgets[key] = value
        root.addLayout(metrics)

        action_row = QtWidgets.QHBoxLayout()
        self.diagnose_button = QtWidgets.QPushButton("▶  Safe Diagnosis")
        self.diagnose_button.setObjectName("primaryButton")
        self.diagnose_button.clicked.connect(self.run_diagnosis)
        action_row.addWidget(self.diagnose_button)
        self.repair_button = QtWidgets.QPushButton("Repair Network…")
        self.repair_button.clicked.connect(self.open_repairs)
        action_row.addWidget(self.repair_button)
        self.export_button = QtWidgets.QPushButton("Export report…")
        self.export_button.setEnabled(False)
        self.export_button.clicked.connect(self.export_report)
        action_row.addWidget(self.export_button)
        action_row.addStretch(1)
        self.progress_label = QtWidgets.QLabel("Read-only diagnosis. No settings are changed.")
        action_row.addWidget(self.progress_label, 2)
        root.addLayout(action_row)

        splitter = QtWidgets.QSplitter(QtCore.Qt.Orientation.Vertical)
        results_panel = QtWidgets.QWidget()
        results_layout = QtWidgets.QVBoxLayout(results_panel)
        results_layout.setContentsMargins(0, 0, 0, 0)
        section = QtWidgets.QLabel("Diagnostic results")
        section.setObjectName("sectionTitle")
        results_layout.addWidget(section)
        self.table = QtWidgets.QTableWidget(0, 3)
        self.table.setHorizontalHeaderLabels(["STATUS", "CHECK", "DETAILS"])
        self.table.horizontalHeader().setSectionResizeMode(0, QtWidgets.QHeaderView.ResizeMode.ResizeToContents)
        self.table.horizontalHeader().setSectionResizeMode(1, QtWidgets.QHeaderView.ResizeMode.ResizeToContents)
        self.table.horizontalHeader().setSectionResizeMode(2, QtWidgets.QHeaderView.ResizeMode.Stretch)
        self.table.verticalHeader().setVisible(False)
        self.table.setEditTriggers(QtWidgets.QAbstractItemView.EditTrigger.NoEditTriggers)
        self.table.setSelectionBehavior(QtWidgets.QAbstractItemView.SelectionBehavior.SelectRows)
        self.table.setAlternatingRowColors(True)
        results_layout.addWidget(self.table)

        report_panel = QtWidgets.QWidget()
        report_layout = QtWidgets.QVBoxLayout(report_panel)
        report_layout.setContentsMargins(0, 0, 0, 0)
        report_heading = QtWidgets.QLabel("Detailed report")
        report_heading.setObjectName("sectionTitle")
        report_layout.addWidget(report_heading)
        self.report_text = QtWidgets.QPlainTextEdit()
        self.report_text.setReadOnly(True)
        self.report_text.setPlaceholderText("Run Safe Diagnosis to see network checks and guidance.")
        self.report_text.setMaximumBlockCount(3000)
        report_layout.addWidget(self.report_text)
        splitter.addWidget(results_panel)
        splitter.addWidget(report_panel)
        splitter.setSizes([350, 250])
        root.addWidget(splitter, 1)

        foot = QtWidgets.QLabel("Safe mode: no firewall disabling, VPN changes, or automatic DNS edits. System repairs require a confirmation and Windows UAC.")
        foot.setObjectName("footer")
        foot.setWordWrap(True)
        root.addWidget(foot)

        self.setCentralWidget(central)

    def _apply_theme(self) -> None:
        if self._dark:
            bg, panel, text, muted, border, input_bg = "#111827", "#1f2937", "#f3f4f6", "#9ca3af", "#374151", "#111827"
            accent, hover = "#38bdf8", "#0ea5e9"
        else:
            bg, panel, text, muted, border, input_bg = "#f3f6fb", "#ffffff", "#172033", "#64748b", "#dce4ef", "#ffffff"
            accent, hover = "#0369a1", "#075985"
        self.setStyleSheet(f"""
            QMainWindow, QWidget {{ background: {bg}; color: {text}; font-family: 'Segoe UI'; font-size: 10pt; }}
            QLabel#title {{ font-size: 25pt; font-weight: 700; color: {accent}; }}
            QLabel#subtitle, QLabel#footer, QLabel#adminLabel {{ color: {muted}; }}
            QLabel#banner {{ background: {panel}; border: 1px solid {border}; border-radius: 10px; padding: 12px; font-weight: 600; }}
            QLabel#sectionTitle {{ font-size: 13pt; font-weight: 700; padding: 5px 0; }}
            QFrame#metricCard {{ background: {panel}; border: 1px solid {border}; border-radius: 10px; }}
            QLabel#metricCaption {{ color: {muted}; font-size: 8pt; font-weight: 700; }}
            QLabel#metricValue {{ font-size: 12pt; font-weight: 700; }}
            QPushButton {{ background: {panel}; border: 1px solid {border}; border-radius: 8px; padding: 9px 14px; font-weight: 600; }}
            QPushButton:hover {{ border-color: {accent}; }}
            QPushButton:disabled {{ color: {muted}; }}
            QPushButton#primaryButton {{ background: {accent}; color: #062033; border: 0; font-size: 11pt; padding: 11px 18px; }}
            QPushButton#primaryButton:hover {{ background: {hover}; color: white; }}
            QComboBox, QLineEdit, QPlainTextEdit, QTableWidget {{ background: {input_bg}; border: 1px solid {border}; border-radius: 7px; padding: 7px; selection-background-color: {accent}; }}
            QHeaderView::section {{ background: {panel}; color: {muted}; border: 0; border-bottom: 1px solid {border}; padding: 7px; font-weight: 700; }}
            QTableWidget {{ gridline-color: {border}; }}
            QTableWidget::item {{ padding: 6px; }}
            QGroupBox {{ border: 1px solid {border}; border-radius: 9px; margin-top: 12px; padding: 12px; font-weight: 700; }}
            QGroupBox::title {{ subcontrol-origin: margin; left: 12px; padding: 0 5px; }}
            QScrollBar:vertical {{ background: {bg}; width: 12px; margin: 0; }}
            QScrollBar::handle:vertical {{ background: {border}; border-radius: 5px; min-height: 24px; }}
        """)
        self.theme_button.setText("☀ Light mode" if self._dark else "☾ Dark mode")

    def _toggle_theme(self) -> None:
        self._dark = not self._dark
        self._apply_theme()

    def _selected_alias(self) -> str | None:
        return self.adapter_combo.currentData()

    def refresh_adapters(self) -> None:
        self.refresh_button.setEnabled(False)
        self.progress_label.setText("Reading adapter settings…")
        QtWidgets.QApplication.processEvents()
        try:
            self._adapters = detect_adapters()
        except Exception as exc:
            logging.exception("Adapter refresh failed")
            self._adapters = []
            self.banner.setText(f"Could not read adapter settings: {exc}")
        self.adapter_combo.blockSignals(True)
        previous = self._selected_alias()
        self.adapter_combo.clear()
        for adapter in self._adapters:
            suffix = " · connected" if adapter.active else f" · {adapter.status.lower()}"
            self.adapter_combo.addItem(adapter.alias + suffix, adapter.alias)
        if previous:
            index = self.adapter_combo.findData(previous)
            if index >= 0:
                self.adapter_combo.setCurrentIndex(index)
        self.adapter_combo.blockSignals(False)
        self.refresh_button.setEnabled(True)
        self._adapter_changed()
        if not self._adapters:
            self.progress_label.setText("No network adapters were returned.")
        else:
            self.progress_label.setText(f"Found {len(self._adapters)} adapter(s). Run Safe Diagnosis for full checks.")

    def _adapter_changed(self, *_args: Any) -> None:
        alias = self._selected_alias()
        adapter = next((a for a in self._adapters if a.alias == alias), None)
        self.metric_widgets["ipv4"].setText(", ".join(adapter.ipv4) if adapter and adapter.ipv4 else "Not returned")
        self.metric_widgets["gateway"].setText(", ".join(adapter.gateways) if adapter and adapter.gateways else "Not returned")
        self.metric_widgets["dhcp"].setText("Enabled" if adapter and adapter.dhcp_enabled else ("Disabled" if adapter and adapter.dhcp_enabled is False else "Unknown"))
        dns = adapter.dns_servers if adapter else []
        if not dns and adapter:
            dns = adapter.dhcp_dns_servers
        self.metric_widgets["dns"].setText(", ".join(dns) if dns else "Not returned")

    def run_diagnosis(self) -> None:
        if self._worker and self._worker.isRunning():
            return
        self.diagnose_button.setEnabled(False)
        self.refresh_button.setEnabled(False)
        self.progress_label.setText("Starting read-only checks…")
        self.table.setRowCount(0)
        self._worker = DiagnosisWorker(self._selected_alias())
        self._worker.progress.connect(self.progress_label.setText)
        self._worker.completed.connect(self._diagnosis_completed)
        self._worker.failed.connect(self._diagnosis_failed)
        self._worker.finished.connect(self._worker_finished)
        self._worker.start()

    @QtCore.Slot(dict)
    def _diagnosis_completed(self, report: dict[str, Any]) -> None:
        self._report = report
        self.export_button.setEnabled(True)
        self.report_text.setPlainText(format_report(report))
        self._populate_checks(report.get("checks", []))
        summary = report.get("summary", "Diagnosis complete.")
        self.banner.setText(summary)
        self.progress_label.setText("Diagnosis complete — no settings were changed.")
        selected = report.get("adapter") or {}
        if selected:
            for item in report.get("adapters", []):
                if item.get("alias") == selected.get("alias"):
                    adapter = AdapterInfo(**{k: v for k, v in item.items() if k in AdapterInfo.__dataclass_fields__})
                    self._adapters = [adapter if a.alias == adapter.alias else a for a in self._adapters]
                    break
        logging.info("Diagnosis shown in GUI summary=%s", summary)

    @QtCore.Slot(str)
    def _diagnosis_failed(self, message: str) -> None:
        self.banner.setText("Diagnosis could not complete: " + message)
        self.progress_label.setText("Diagnosis failed. See the log file for details.")

    @QtCore.Slot()
    def _worker_finished(self) -> None:
        self.diagnose_button.setEnabled(True)
        self.refresh_button.setEnabled(True)

    def _populate_checks(self, checks: list[dict[str, str]]) -> None:
        self.table.setRowCount(len(checks))
        colors = {"pass": "#22c55e", "fail": "#ef4444", "warning": "#f59e0b", "info": "#38bdf8"}
        for row, check in enumerate(checks):
            status = check.get("status", "info").upper()
            status_item = QtWidgets.QTableWidgetItem("●  " + status)
            status_item.setForeground(QtGui.QBrush(QtGui.QColor(colors.get(check.get("status", "info"), "#94a3b8"))))
            status_item.setFont(QtGui.QFont("Segoe UI", 9, QtGui.QFont.Weight.Bold))
            name_item = QtWidgets.QTableWidgetItem(check.get("title", "Check"))
            detail_item = QtWidgets.QTableWidgetItem(check.get("detail", ""))
            detail_item.setToolTip(check.get("detail", ""))
            self.table.setItem(row, 0, status_item)
            self.table.setItem(row, 1, name_item)
            self.table.setItem(row, 2, detail_item)
            self.table.setRowHeight(row, 42)

    def export_report(self) -> None:
        if not self._report:
            return
        default = f"DNS-Fixer-Pro-report-{time.strftime('%Y%m%d-%H%M%S')}.txt"
        path, _ = QtWidgets.QFileDialog.getSaveFileName(self, "Save diagnostic report", str(Path.home() / default), "Text report (*.txt)")
        if not path:
            return
        try:
            Path(path).write_text(format_report(self._report), encoding="utf-8")
            self.progress_label.setText(f"Report saved to {path}")
            logging.info("User exported diagnostic report path=%s", path)
        except OSError as exc:
            QtWidgets.QMessageBox.critical(self, "Could not save report", str(exc))

    def open_repairs(self) -> None:
        alias = self._selected_alias()
        if not alias:
            QtWidgets.QMessageBox.warning(self, "No adapter", "Select a network adapter first.")
            return
        dialog = RepairDialog(alias, self)
        dialog.repair_requested.connect(self.confirm_repair)
        dialog.exec()

    def confirm_repair(self, task: str, dns_servers: list[str]) -> None:
        if (self._worker is not None and self._worker.isRunning()) or self._pending_result is not None:
            QtWidgets.QMessageBox.information(self, "Repair in progress", "Wait for the current repair to finish before starting another.")
            return
        if task == "custom_dns":
            try:
                dns_servers = [str(ipaddress.IPv4Address(value.strip())) for value in dns_servers]
            except ipaddress.AddressValueError:
                QtWidgets.QMessageBox.warning(self, "Invalid DNS address", "Enter one or two valid IPv4 DNS server addresses.")
                return
            if not 1 <= len(dns_servers) <= 2:
                QtWidgets.QMessageBox.warning(self, "DNS address required", "Enter one or two valid IPv4 DNS server addresses.")
                return
        alias = self._selected_alias()
        if not alias:
            return
        descriptions = {
            "flush_dns": "Clear the Windows DNS resolver cache. No adapter settings will change.",
            "renew_dhcp": f"Ask DHCP for a fresh lease on {alias}. Wi‑Fi/network connectivity may pause briefly.",
            "automatic_dhcp_dns": f"Set IPv4 addressing to DHCP and reset DNS to automatic on {alias}. Current settings will be backed up where possible. This replaces static IPv4/DNS settings on that adapter.",
            "custom_dns": f"Set DNS on {alias} to: {', '.join(dns_servers)}. Only continue if your network policy permits these resolver addresses.",
            "reset_winsock": "Reset the Windows Winsock catalog. Network applications may need restarting; a Windows restart may be required.",
            "reset_tcpip": "Reset the Windows TCP/IP stack. This is a high-impact change and normally requires a Windows restart.",
        }
        title = "Confirm network repair"
        message = descriptions.get(task, "Run selected repair?") + "\n\nThis operation is logged. Continue?"
        box = QtWidgets.QMessageBox(QtWidgets.QMessageBox.Icon.Warning, title, message, parent=self)
        box.setStandardButtons(QtWidgets.QMessageBox.StandardButton.Yes | QtWidgets.QMessageBox.StandardButton.No)
        box.setDefaultButton(QtWidgets.QMessageBox.StandardButton.No)
        if box.exec() != QtWidgets.QMessageBox.StandardButton.Yes:
            logging.info("User cancelled repair task=%s adapter=%s", task, alias)
            return
        logging.warning("User confirmed repair task=%s adapter=%s", task, alias)
        if is_admin():
            self._start_repair_worker(task, alias, dns_servers)
        else:
            self._launch_elevated(task, alias, dns_servers)

    def _start_repair_worker(self, task: str, alias: str, dns_servers: list[str]) -> None:
        self.repair_button.setEnabled(False)
        self.progress_label.setText("Running confirmed repair…")
        self._worker = RepairWorker(task, alias, dns_servers)
        self._worker.completed.connect(self._repair_completed)
        self._worker.failed.connect(self._repair_failed)
        self._worker.finished.connect(lambda: self.repair_button.setEnabled(True))
        self._worker.start()

    def _launch_elevated(self, task: str, alias: str, dns_servers: list[str]) -> None:
        ipc_dir = app_data_dir() / "ipc"
        ipc_dir.mkdir(parents=True, exist_ok=True)
        fd, result_name = tempfile.mkstemp(prefix="repair-", suffix=".json", dir=ipc_dir)
        os.close(fd)
        Path(result_name).unlink(missing_ok=True)
        payload = base64.urlsafe_b64encode(json.dumps({"alias": alias, "dns_servers": dns_servers}).encode("utf-8")).decode("ascii")
        if getattr(sys, "frozen", False):
            executable = sys.executable
            args = ["--elevated-task", task, "--elevated-data", payload, "--result-file", result_name]
        else:
            executable = sys.executable
            script = str(Path(__file__).resolve())
            args = ["-u", script, "--elevated-task", task, "--elevated-data", payload, "--result-file", result_name]
        parameters = subprocess.list2cmdline(args)
        try:
            # ShellExecuteW's return value is an HINSTANCE; <= 32 indicates failure.
            shell_execute = ctypes.windll.shell32.ShellExecuteW
            shell_execute.restype = ctypes.c_void_p
            result = shell_execute(None, "runas", executable, parameters, str(Path(__file__).parent), 1)
            code = int(result or 0)
            if code <= 32:
                Path(result_name).unlink(missing_ok=True)
                if code == 1223:
                    self.progress_label.setText("Administrator elevation was cancelled; no repair ran.")
                else:
                    QtWidgets.QMessageBox.critical(self, "Could not request elevation", f"Windows ShellExecute error code: {code}")
                logging.warning("UAC elevation failed/cancelled code=%s task=%s", code, task)
                return
        except Exception as exc:
            Path(result_name).unlink(missing_ok=True)
            QtWidgets.QMessageBox.critical(self, "Could not request elevation", str(exc))
            logging.exception("Could not launch elevated repair")
            return
        self.repair_button.setEnabled(False)
        self.progress_label.setText("Waiting for Windows administrator approval and repair result…")
        self._pending_result = Path(result_name)
        self._pending_deadline = time.monotonic() + 240
        self._poll_timer.start()

    def _poll_elevated_result(self) -> None:
        if not self._pending_result:
            self._poll_timer.stop()
            return
        if self._pending_result.exists():
            try:
                outcome = json.loads(self._pending_result.read_text(encoding="utf-8"))
            except (OSError, json.JSONDecodeError) as exc:
                self._repair_failed(f"Could not read repair result: {exc}")
            else:
                self._repair_completed(outcome)
            self._pending_result.unlink(missing_ok=True)
            self._pending_result = None
            self._poll_timer.stop()
        elif time.monotonic() > self._pending_deadline:
            self._pending_result.unlink(missing_ok=True)
            self._pending_result = None
            self._poll_timer.stop()
            self.repair_button.setEnabled(True)
            self.progress_label.setText("No repair result arrived. UAC may have been dismissed or the helper did not start.")

    @QtCore.Slot(dict)
    def _repair_completed(self, outcome: dict[str, Any]) -> None:
        self.repair_button.setEnabled(True)
        text = format_repair_outcome(outcome)
        self.progress_label.setText("Repair succeeded." if outcome.get("ok") else "Repair reported an error; see the details.")
        self.banner.setText(text.splitlines()[0] if text else "Repair completed.")
        self.report_text.setPlainText((self.report_text.toPlainText() + "\n\n" if self.report_text.toPlainText() else "") + text)
        logging.info("Repair result presented: %s", text)
        if outcome.get("ok"):
            QtCore.QTimer.singleShot(800, self.run_diagnosis)

    @QtCore.Slot(str)
    def _repair_failed(self, message: str) -> None:
        self.repair_button.setEnabled(True)
        self.progress_label.setText("Repair failed.")
        QtWidgets.QMessageBox.critical(self, "Repair failed", message)


def main() -> int:
    if _run_helper_if_requested(sys.argv[1:]):
        return 1
    configure_logging()
    logging.info("DNS Fixer Pro started; admin=%s", is_admin())
    app = QtWidgets.QApplication(sys.argv)
    app.setApplicationName(APP_TITLE)
    app.setOrganizationName("DNS Fixer Pro")
    window = MainWindow()
    window.show()
    return app.exec()


if __name__ == "__main__":
    raise SystemExit(main())

