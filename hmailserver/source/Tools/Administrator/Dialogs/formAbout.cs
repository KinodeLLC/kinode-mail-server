// Copyright (c) 2010 Martin Knafve / hMailServer.com.  
// http://www.hmailserver.com

using System;
using System.Windows.Forms;
using hMailServer.Administrator.Utilities;

namespace hMailServer.Administrator
{
   public partial class formAbout : Form
   {
      public formAbout()
      {
         InitializeComponent();

         hMailServer.Application application = APICreator.Application;

         labelVersion.Text = "hMailServer " + application.Version;

         Strings.Localize(this);
         Text = "About Kinode Mail Server";
      }

      private void linkVisitors_LinkClicked(object sender, LinkLabelLinkClickedEventArgs e)
      {
         OpenUrl("http://www.hmailserver.com/documentation/?page=information_author");
      }

      private void linkHmailSource_LinkClicked(object sender, LinkLabelLinkClickedEventArgs e)
      {
         OpenUrl("https://github.com/hmailserver/hmailserver");
      }

      private void linkKinodeSource_LinkClicked(object sender, LinkLabelLinkClickedEventArgs e)
      {
         OpenUrl("https://github.com/KinodeLLC/kinode-mail");
      }

      private void linkCombinedSource_LinkClicked(object sender, LinkLabelLinkClickedEventArgs e)
      {
         OpenUrl("https://github.com/KinodeLLC/kinode-mail-server");
      }

      private void OpenUrl(string url)
      {
         try
         {
            System.Diagnostics.Process.Start(url);
         }
         catch (Exception ex)
         {
            MessageBox.Show(Strings.Localize("Web browser could not be started.") + Environment.NewLine + ex.Message, EnumStrings.hMailServerAdministrator, MessageBoxButtons.OK, MessageBoxIcon.Warning);
         }
      }
   }
}
