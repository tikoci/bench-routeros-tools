/ip ssh set password-authentication=yes
/interface ethernet set [ find default-name=ether1 ] disable-running-check=no
/interface ethernet set [ find default-name=ether2 ] disable-running-check=no
/ip address add address=192.168.10.10/24 interface=ether2 network=192.168.10.0
/ip dhcp-client add add-default-route=no interface=ether1 name=client1
/ip firewall filter add action=passthrough chain=input comment="counts connections from outside" connection-state=new in-interface=ether2 src-address=!192.168.0.0/16
/ip route add dst-address=0.0.0.0/0 gateway=192.168.10.1
/system identity set name=staff
/user ssh-keys add info=quickchr@bench-d636da0c-staff key="ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIBKzB12Vo7yODu0/Y85VexiGpAKWh8+yUkHNQcbBoAJl quickchr@bench-d636da0c-staff" user=quickchr
/user address= comment=system default user disabled=false group=full inactivity-policy=none inactivity-timeout=10m name=admin
/user address= disabled=false group=full inactivity-policy=none inactivity-timeout=10m name=quickchr
