param([Parameter(Mandatory)][long]$WindowHandle)
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName UIAutomationClient, UIAutomationTypes
$window = [Windows.Automation.AutomationElement]::FromHandle([IntPtr]::new($WindowHandle))
if (!$window) { throw 'The installed window is missing from Windows UI Automation.' }
$named = [Windows.Automation.PropertyCondition]::new([Windows.Automation.AutomationElement]::NameProperty, 'Continue writing')
$action = $window.FindFirst([Windows.Automation.TreeScope]::Descendants, $named)
if (!$action) { throw 'The native accessibility tree does not expose Continue writing.' }
if ($action.Current.ControlType.ProgrammaticName -ne 'ControlType.Button') { throw 'The primary control has no native button role.' }
$action.SetFocus()
$clock=[Diagnostics.Stopwatch]::StartNew()
do {
  $focused=[Windows.Automation.AutomationElement]::FocusedElement
  if ($focused -and $focused.Current.Name -eq 'Continue writing') { break }
  Start-Sleep -Milliseconds 100
} while ($clock.Elapsed.TotalSeconds -lt 4)
if (!$focused -or $focused.Current.Name -ne 'Continue writing') { throw ('Native keyboard focus is on ' + $focused.Current.Name) }
$region = [Windows.Automation.PropertyCondition]::new([Windows.Automation.AutomationElement]::NameProperty, 'Notifications')
if (!$window.FindFirst([Windows.Automation.TreeScope]::Descendants, $region)) { throw 'The notification region is missing from the native tree.' }
Write-Output 'PASS: Windows UI Automation exposed the named button, keyboard focus and notification region.'
Add-Type -AssemblyName WindowsBase
$refs=@([Windows.Automation.AutomationElement].Assembly.Location,[Windows.Automation.AutomationElementIdentifiers].Assembly.Location,[Windows.Rect].Assembly.Location)
Add-Type -ReferencedAssemblies $refs -TypeDefinition @'
using System;
using System.Threading;
using System.Windows.Automation;
public static class QuillgonActivityProbe {
  public static readonly ManualResetEvent Completed = new ManualResetEvent(false);
  public static void OnChange(object sender, AutomationEventArgs args) {
    try {
      var element = (AutomationElement)sender;
      string text = element.Current.Name;
      object pattern;
      if (element.TryGetCurrentPattern(TextPattern.Pattern,out pattern)) text += " " + ((TextPattern)pattern).DocumentRange.GetText(400);
      var names = element.FindAll(TreeScope.Descendants, new PropertyCondition(AutomationElement.ControlTypeProperty,ControlType.Text));
      foreach (AutomationElement entry in names) text += " " + entry.Current.Name;
      Console.WriteLine(args.EventId.ProgrammaticName + " | " + text);
      if (text.IndexOf("reader completed",StringComparison.OrdinalIgnoreCase)>=0) Completed.Set();
    } catch(ElementNotAvailableException) { }
  }
  public static void Listen(AutomationElement window) {
    Automation.AddAutomationEventHandler(AutomationElementIdentifiers.LiveRegionChangedEvent,window,TreeScope.Subtree,OnChange);
    Automation.AddAutomationEventHandler(AutomationElementIdentifiers.NotificationEvent,window,TreeScope.Subtree,OnChange);
  }
}
'@
[QuillgonActivityProbe]::Listen($window)
Write-Output 'READY FOR READER'
if (![QuillgonActivityProbe]::Completed.WaitOne(60000)) { throw 'Windows did not announce completion of the reader report.' }
Write-Output 'PASS: native accessibility event announced reader completed.'
