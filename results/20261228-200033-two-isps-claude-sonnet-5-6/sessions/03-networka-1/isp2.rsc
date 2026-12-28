/ip ssh set password-authentication=yes
/interface bridge add comment="stands for the internet" name=internet
/interface ethernet set [ find default-name=ether1 ] disable-running-check=no
/interface ethernet set [ find default-name=ether2 ] disable-running-check=no
/ip address add address=203.0.113.10 interface=internet network=203.0.113.10
/ip address add address=203.0.113.11 interface=internet network=203.0.113.11
/ip address add address=203.0.113.12 interface=internet network=203.0.113.12
/ip address add address=203.0.113.13 interface=internet network=203.0.113.13
/ip address add address=203.0.113.14 interface=internet network=203.0.113.14
/ip address add address=203.0.113.15 interface=internet network=203.0.113.15
/ip address add address=203.0.113.16 interface=internet network=203.0.113.16
/ip address add address=203.0.113.17 interface=internet network=203.0.113.17
/ip address add address=203.0.113.18 interface=internet network=203.0.113.18
/ip address add address=203.0.113.19 interface=internet network=203.0.113.19
/ip address add address=203.0.113.20 interface=internet network=203.0.113.20
/ip address add address=203.0.113.21 interface=internet network=203.0.113.21
/ip address add address=203.0.113.22 interface=internet network=203.0.113.22
/ip address add address=203.0.113.23 interface=internet network=203.0.113.23
/ip address add address=203.0.113.24 interface=internet network=203.0.113.24
/ip address add address=203.0.113.25 interface=internet network=203.0.113.25
/ip address add address=203.0.113.26 interface=internet network=203.0.113.26
/ip address add address=203.0.113.27 interface=internet network=203.0.113.27
/ip address add address=203.0.113.28 interface=internet network=203.0.113.28
/ip address add address=203.0.113.29 interface=internet network=203.0.113.29
/ip address add address=203.0.113.30 interface=internet network=203.0.113.30
/ip address add address=203.0.113.31 interface=internet network=203.0.113.31
/ip address add address=203.0.113.32 interface=internet network=203.0.113.32
/ip address add address=203.0.113.33 interface=internet network=203.0.113.33
/ip address add address=203.0.113.34 interface=internet network=203.0.113.34
/ip address add address=203.0.113.35 interface=internet network=203.0.113.35
/ip address add address=203.0.113.36 interface=internet network=203.0.113.36
/ip address add address=203.0.113.37 interface=internet network=203.0.113.37
/ip address add address=203.0.113.38 interface=internet network=203.0.113.38
/ip address add address=203.0.113.39 interface=internet network=203.0.113.39
/ip address add address=203.0.113.40 interface=internet network=203.0.113.40
/ip address add address=203.0.113.41 interface=internet network=203.0.113.41
/ip address add address=203.0.113.42 interface=internet network=203.0.113.42
/ip address add address=203.0.113.43 interface=internet network=203.0.113.43
/ip address add address=203.0.113.44 interface=internet network=203.0.113.44
/ip address add address=203.0.113.45 interface=internet network=203.0.113.45
/ip address add address=203.0.113.46 interface=internet network=203.0.113.46
/ip address add address=203.0.113.47 interface=internet network=203.0.113.47
/ip address add address=203.0.113.48 interface=internet network=203.0.113.48
/ip address add address=203.0.113.49 interface=internet network=203.0.113.49
/ip address add address=203.0.113.50 interface=internet network=203.0.113.50
/ip address add address=203.0.113.51 interface=internet network=203.0.113.51
/ip address add address=203.0.113.52 interface=internet network=203.0.113.52
/ip address add address=203.0.113.53 interface=internet network=203.0.113.53
/ip address add address=203.0.113.54 interface=internet network=203.0.113.54
/ip address add address=203.0.113.55 interface=internet network=203.0.113.55
/ip address add address=203.0.113.56 interface=internet network=203.0.113.56
/ip address add address=203.0.113.57 interface=internet network=203.0.113.57
/ip address add address=203.0.113.58 interface=internet network=203.0.113.58
/ip address add address=203.0.113.59 interface=internet network=203.0.113.59
/ip address add address=203.0.113.60 interface=internet network=203.0.113.60
/ip address add address=198.51.100.1/30 comment=customer interface=ether2 network=198.51.100.0
/ip dhcp-client add add-default-route=no interface=ether1 name=client1
/ip firewall filter add action=passthrough chain=input comment="counts web connections" connection-state=new dst-address=203.0.113.10 dst-port=80 protocol=tcp
/ip firewall mangle add action=change-ttl chain=postrouting comment="tells the ISPs apart" new-ttl=set:202 src-address=203.0.113.0/24
/system identity set name=isp2
/user ssh-keys add info=quickchr@bench-b454273f-isp2 key="ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIEC49nZtZ6T4CUrSQaay8VR3T+JcP1ruewIHoLWk+MHz quickchr@bench-b454273f-isp2" user=quickchr
/user address= comment=system default user disabled=false group=full inactivity-policy=none inactivity-timeout=10m name=admin
/user address= disabled=false group=full inactivity-policy=none inactivity-timeout=10m name=quickchr
