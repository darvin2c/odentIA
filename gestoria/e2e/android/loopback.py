"""Permite HTTP solo al servidor efímero del corredor de CI, conectado por adb reverse."""
from pathlib import Path
import sys
import xml.etree.ElementTree as ET

root = Path(sys.argv[1])
android = "http://schemas.android.com/apk/res/android"
ET.register_namespace("android", android)
ET.register_namespace("tools", "http://schemas.android.com/tools")
manifest = root / "AndroidManifest.xml"
tree = ET.parse(manifest)
tree.getroot().find("application").set(f"{{{android}}}networkSecurityConfig", "@xml/qa_loopback")
tree.write(manifest, encoding="utf-8", xml_declaration=True)
resource = root / "res/xml/qa_loopback.xml"
resource.parent.mkdir(exist_ok=True)
resource.write_text("""<network-security-config>
  <base-config cleartextTrafficPermitted="false"/>
  <domain-config cleartextTrafficPermitted="true"><domain includeSubdomains="false">127.0.0.1</domain></domain-config>
</network-security-config>""", encoding="utf-8")
