param([Parameter(Mandatory)][int]$AppPid)
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName UIAutomationClient, UIAutomationTypes
$desktop = [Windows.Automation.AutomationElement]::RootElement
$pidFilter = [Windows.Automation.PropertyCondition]::new([Windows.Automation.AutomationElement]::ProcessIdProperty, $AppPid)
$window = $desktop.FindFirst([Windows.Automation.TreeScope]::Children, $pidFilter)
if (!$window) { throw 'The installed window is missing from Windows UI Automation.' }
$named = [Windows.Automation.PropertyCondition]::new([Windows.Automation.AutomationElement]::NameProperty, 'Continue writing')
$action = $window.FindFirst([Windows.Automation.TreeScope]::Descendants, $named)
if (!$action) { throw 'The native accessibility tree does not expose Continue writing.' }
if ($action.Current.ControlType.ProgrammaticName -ne 'ControlType.Button') { throw 'The primary control has no native button role.' }
$action.SetFocus()
if ([Windows.Automation.AutomationElement]::FocusedElement.Current.Name -ne 'Continue writing') { throw 'Native keyboard focus did not reach Continue writing.' }
$region = [Windows.Automation.PropertyCondition]::new([Windows.Automation.AutomationElement]::NameProperty, 'Notifications')
if (!$window.FindFirst([Windows.Automation.TreeScope]::Descendants, $region)) { throw 'The notification region is missing from the native tree.' }
Write-Output 'PASS: Windows UI Automation exposed the named button, keyboard focus and notification region.'
