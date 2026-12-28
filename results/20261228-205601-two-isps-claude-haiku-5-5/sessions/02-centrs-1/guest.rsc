/ip ssh set password-authentication=yes
/interface ethernet set [ find default-name=ether1 ] disable-running-check=no
/interface ethernet set [ find default-name=ether2 ] disable-running-check=no
/ip address add address=192.168.20.10/24 interface=ether2 network=192.168.20.0
/ip dhcp-client add add-default-route=no interface=ether1 name=client1
/ip firewall filter add action=passthrough chain=input comment="counts connections from outside" connection-state=new in-interface=ether2 src-address=!192.168.0.0/16
/ip route add dst-address=0.0.0.0/0 gateway=192.168.20.1
/system identity set name=guest
/user ssh-keys add info=quickchr@bench-d636da0c-guest key="ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIKdROVw2us296IidjDt/coNMp5AIiy5h8pwM7Px1yxKy quickchr@bench-d636da0c-guest" user=quickchr
/user address= comment=system default user disabled=false group=full inactivity-policy=none inactivity-timeout=10m name=admin
/user address= disabled=false group=full inactivity-policy=none inactivity-timeout=10m name=quickchr
