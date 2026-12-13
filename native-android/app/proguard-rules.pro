# JSch instantiates protocol algorithms by class name.
-keep class com.jcraft.jsch.** { *; }
-dontwarn org.bouncycastle.**
-dontwarn com.jcraft.jzlib.**
-dontwarn net.i2p.crypto.eddsa.**
-dontwarn org.newsclub.net.unix.**
-dontwarn org.apache.logging.log4j.**
-dontwarn org.slf4j.**
# Desktop-only JSch agent and Kerberos providers are unused on Android.
-dontwarn com.sun.jna.**
-dontwarn org.ietf.jgss.**
