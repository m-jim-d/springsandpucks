/*
Copyright 2026 James D. Miller

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
*/

// Tug of Log (tL) module
// tug-of-log.js
   console.log('tL _*-*_');

/*
gwModule.js has an alphabetical list of all modules and their nicknames as added to the windows namespace.
*/

window.tL = (function() {
   "use strict";
   
   // Names starting with m_ indicate module-scope globals.
   
   // Distance from the log's starting position to each end line.
   var m_endLineOffset_m = 3.0;
   // The end lines are drawn short of the top and bottom fence by this much (keeps them out of the help messages).
   var m_endLineMargin_m = 1.75;
   // Drone jet strength as a fraction of the jet force available to a human.
   var m_droneThrottle = 1.0;
   // Jet strength, for all the tugging pucks, as a fraction of the normal Puck Popper jet.
   var m_jetStrengthFraction = 0.5;
   // All jets (drone and human) are disabled for this long at the start of the game.
   var m_jetStartDelay_s = 11.0;
   // Each team starts in a fan pattern, centered on the horizontal, at the end of the log. The fan is limited to this half angle.
   var m_fanHalfAngle_deg = 60.0;
   // Minimum gap between neighboring pucks in the fan. Ropes are lengthened, if needed, to keep this gap.
   var m_fanGap_m = 0.15;
   // The drones stop targeting the humans when the log gets this far (as a fraction of the distance to the end line) toward the human side.
   var m_aimAsideTrigger_fraction = 0.5;
   // After that, the drones shoot past the humans, at this angle off the horizontal (up for drones in the upper half of the fan, down for the lower half, alternating up and down for a middle drone).
   var m_aimAside_deg = 20.0;
   // Each drone's first bullet stream is aimed this far off the center of its target. This breaks the symmetry at the start (easier to see who is shooting).
   var m_firstStreamOffset_deg = 0.5;
   // Testing mode: all the human pucks (network clients) reproduce the keyboard actions of the host.
   var m_testMode_mirrorHost = false;
   
   var m_log, m_logStart_x_m, m_endLine_x_m, m_sides, m_gameOver, m_winnerSide, m_gameTimer_s, m_jetsEnabled, m_aimAside;
   
   // module globals for objects brought in by initializeModule
   // (none)
   
   ///////////////////////////////////////////////////////////////////////////////////////////////////////////////
   ///////////////////////////////////////////////////////////////////////////////////////////////////////////////
   
   function initializeModule() {
   }
   
   function isNPC( clientName) {
      return (clientName.slice(0,3) == 'NPC');
   }
   
   function sideOfClient( clientName) {
      if (m_sides.left.includes( clientName)) return 'left';
      if (m_sides.right.includes( clientName)) return 'right';
      return null;
   }
   
   // Each drone targets the human in the matching position on the other team. If that one is gone, pick from the survivors.
   function targetForDrone( clientName, side) {
      let index = m_sides[ side].indexOf( clientName);
      let otherSide = (side == 'left') ? 'right' : 'left';
      let pucks = m_sides[ otherSide].map( name => {
         let client = gW.clients[ name];
         return (client && client.puck && ( ! client.puck.deleted) && ( ! isNPC( name))) ? client.puck : null;
      });
      if (pucks[ index]) return pucks[ index];
      
      let survivors = pucks.filter( puck => puck);
      return (survivors.length > 0) ? survivors[ index % survivors.length] : null;
   }
   
   // No jet force, no jet display.
   function turnOffDroneJet( puck) {
      puck.jet_force_2d_N = new wS.Vec2D(0.0, 0.0);
      puck.disableJet = true;
   }
   
   // The jetOff flag is checked in the jet's update and draw methods (for human clients).
   function setHumanJetsOff( jetOff) {
      for (let side of ['left','right']) {
         for (let clientName of m_sides[ side]) {
            let client = gW.clients[ clientName];
            if (client && client.puck && ( ! isNPC( clientName))) client.puck.jet.jetOff = jetOff;
         }
      }
   }
   
   // Position a team in a fan pattern, at one end of the log, and tether each puck to the single attachment point there.
   function placeAndTetherTeam( pucks, side, ap_l_2d_m, ropePars) {
      let n = pucks.length;
      if (n == 0) return;
      
      let ap_w_2d_m = m_log.worldPoint( ap_l_2d_m);
      let direction = (side == 'left') ? -1 : +1;
      
      // Angle between neighbors in the fan, and a rope length that keeps them apart.
      let length_m = ropePars.length_m;
      let delta_r = 0;
      if (n > 1) {
         let maxRadius_m = Math.max( ...pucks.map( puck => puck.radius_m));
         let minSeparation_m = (2 * maxRadius_m) + m_fanGap_m;
         let maxDelta_r = (2 * m_fanHalfAngle_deg * (Math.PI/180)) / (n - 1);
         
         delta_r = 2 * Math.asin( Math.min( 1.0, minSeparation_m / (2 * length_m)));
         if (delta_r > maxDelta_r) {
            delta_r = maxDelta_r;
            length_m = minSeparation_m / (2 * Math.sin( delta_r / 2));
         }
      }
      
      pucks.forEach( (puck, i) => {
         let angle_r = (i - (n - 1)/2) * delta_r;
         // Put the puck at the end of an unstretched rope (so no tension at the start).
         let position_2d_m = new wS.Vec2D( ap_w_2d_m.x + direction * length_m * Math.cos( angle_r), ap_w_2d_m.y + length_m * Math.sin( angle_r));
         puck.setPosition( position_2d_m, 0);
         
         new cP.Spring( puck, m_log, Object.assign({}, ropePars, {'name':null, 'length_m':length_m, 'stretch_m':0, 
                                                                  'spo1_ap_l_2d_m':new wS.Vec2D(0,0), 'spo2_ap_l_2d_m':ap_l_2d_m.copy()}));
      });
   }
   
   // Humans (host and network clients) are tethered to the right end of the log. A balancing number of drones are tethered to the left end.
   function setUpTeams() {
      // The ropes in the capture provide the attachment points on the log and a template for the new ropes.
      let ropes = [];
      cP.Spring.applyToAll( spring => {
         let puck = null, ap_l_2d_m = null;
         if (spring.spo1 === m_log) {
            puck = spring.spo2, ap_l_2d_m = spring.spo1_ap_l_2d_m;
         } else if (spring.spo2 === m_log) {
            puck = spring.spo1, ap_l_2d_m = spring.spo2_ap_l_2d_m;
         }
         if (puck && puck.clientName) ropes.push({'spring':spring, 'ap_l_2d_m':ap_l_2d_m.copy()});
      });
      if (ropes.length == 0) return;
      
      let ropePars = Object.assign({}, ropes[0].spring.parsAtBirth);
      let ap_l_2d_m = {'left':null, 'right':null};
      for (let rope of ropes) {
         let side = (m_log.worldPoint( rope.ap_l_2d_m).x < m_logStart_x_m) ? 'left' : 'right';
         if ( ! ap_l_2d_m[ side]) ap_l_2d_m[ side] = rope.ap_l_2d_m;
         rope.spring.deleteThisOne({});
      }
      // If there's no rope on one end (e.g. no puck for the host), use the opposite point on the log.
      if ( ! ap_l_2d_m.left)  ap_l_2d_m.left  = ap_l_2d_m.right.scaleBy(-1);
      if ( ! ap_l_2d_m.right) ap_l_2d_m.right = ap_l_2d_m.left.scaleBy(-1);
      
      let humanPucks = [], dronePucks = [];
      cT.Client.applyToAll( client => {
         if (client.puck) {
            if (isNPC( client.name)) {
               dronePucks.push( client.puck);
            } else {
               humanPucks.push( client.puck);
            }
         }
      });
      
      // Add drones (copies of the one in the capture) to match the number of humans.
      if (dronePucks.length > 0) {
         let templatePuck = dronePucks[0];
         let templateClient = gW.clients[ templatePuck.clientName];
         while (dronePucks.length < humanPucks.length) {
            // The client name gets its index in the constructor.
            let droneClient = new cT.Client({'name':'NPC', 'color':templateClient.color, 'bulletAgeLimit_ms':templateClient.bulletAgeLimit_ms});
            let puckPars = Object.assign({}, templatePuck.parsAtBirth, {'name':null, 'clientName':droneClient.name, 'pinName':null});
            dronePucks.push( new cP.Puck( templatePuck.position_2d_m.copy(), new wS.Vec2D(0.0, 0.0), puckPars));
         }
      }
      
      placeAndTetherTeam( dronePucks, 'left',  ap_l_2d_m.left,  ropePars);
      placeAndTetherTeam( humanPucks, 'right', ap_l_2d_m.right, ropePars);
      
      m_sides.left  = dronePucks.map( puck => puck.clientName);
      m_sides.right = humanPucks.map( puck => puck.clientName);
   }
   
   // For testing: copy the host's puck-control keys (jet, gun, shield) to the network clients on the teams. This
   // overwrites, every frame, any key states coming in from those clients.
   function mirrorHostKeys() {
      let host = gW.clients['local'];
      let keys = ['key_w','key_a','key_s','key_d', 'key_i','key_j','key_k','key_l', 'key_space', 'key_shift','key_ctrl','key_alt'];
      for (let side of ['left','right']) {
         for (let clientName of m_sides[ side]) {
            let client = gW.clients[ clientName];
            if (client && (clientName != 'local') && ( ! isNPC( clientName))) {
               for (let key of keys) client[ key] = host[ key];
            }
         }
      }
   }
   
   function initializeGame() {
      m_gameTimer_s = 0;
      m_jetsEnabled = false;
      m_aimAside = false;
      m_gameOver = false;
      m_winnerSide = null;
      m_sides = {'left':[], 'right':[]};
      
      // The log is the rectangular puck that no client is driving.
      m_log = null;
      cP.Puck.applyToAll( puck => {
         if (( ! m_log) && (puck.shape == 'rect') && ( ! puck.clientName)) m_log = puck;
      });
      if ( ! m_log) return;
      
      m_logStart_x_m = m_log.position_2d_m.x;
      m_endLine_x_m = {'left': m_logStart_x_m - m_endLineOffset_m, 'right': m_logStart_x_m + m_endLineOffset_m};
      
      setUpTeams();
      
      for (let side of ['left','right']) {
         for (let clientName of m_sides[ side]) {
            let client = gW.clients[ clientName];
            let puck = client.puck;
            puck.jet.jet_force_N *= m_jetStrengthFraction;
            
            // Start with the gun pointed toward the log (and the opponent).
            let towardLog_deg = (side == 'right') ? 180 : 0;
            puck.gun.setTubeAngle( towardLog_deg);
            
            if (isNPC( puck.clientName)) {
               // Drones aim using the position of a human puck (no ray casting).
               puck.gun.rayCastOff = true;
               client.tL_firstStreamDone = false;
               turnOffDroneJet( puck);
            } else {
               // Point the jet tube at the log, so the human starts out ready to pull.
               puck.jet.rotateJetToAngle( towardLog_deg);
               
               // Sync the gun and jet angles on the network clients.
               if (clientName != 'local') {
                  pP.gunAngleFromHost( client, 0.0, true);
                  pP.jetAngleFromHost( client);
               }
            }
         }
      }
      
      setHumanJetsOff( true);
      
      gW.messages['gameTitle'].newMessage("Tug of Log", 1.0);
      if ( ! pP.getNpcSleep()) {
         gW.messages['help'].newMessage("Drag the center of the log past your end line." + 
                                      "\\move (w, a,d, s)   shoot (i, j,l, k)   shield (spacebar)" + 
                                      "\\Jets are [base,yellow]disabled[base] for the first " + m_jetStartDelay_s.toFixed(0) + " seconds.", 5.0);
      }
   }
   
   // A human win is submitted to the leaderboard: a time-based result (no scores). A drone win gets the game 
   // summary and the leaderboard report, but nothing is submitted.
   function reportToLeaderBoard( winTime_s) {
      let winnerNames = m_sides[ m_winnerSide];
      let loserNames = m_sides[ (m_winnerSide == 'left') ? 'right' : 'left'];
      
      // This stops the changes to the client scores (see the bullet collisions in boxStuff.js).
      cT.Client.winnerBonusGiven = true;
      
      if (winnerNames.length == 0) return;
      let droneWin = winnerNames.every( isNPC);
      
      // Don't put mirrored (testing mode) players on the leaderboard.
      if (( ! droneWin) && m_testMode_mirrorHost && winnerNames.some( name => (name != 'local'))) {
         gW.messages['lowHelp'].newMessage("Testing mode (mirrored players): no leaderboard report.", 5.0);
         return;
      }
      
      // The winning time goes to the pucks that are still in the game. Popped pucks were added to the summary (without a time) when they popped.
      for (let name of winnerNames) {
         let client = gW.clients[ name];
         if (client && client.puck) {
            client.addScoreToSummary( winTime_s.toFixed(2), gW.getDemoIndex(), pP.getNpcSleepUsage());
            client.winCount += 1;
         }
      }
      // The surviving pucks on the other side are added too (so the drones get counted in a leaderboard submission).
      for (let name of loserNames) {
         let client = gW.clients[ name];
         if (client && client.puck) client.addScoreToSummary('', gW.getDemoIndex(), pP.getNpcSleepUsage());
      }
      // No scores in this game.
      for (let summaryRecord of cT.Client.scoreSummary) summaryRecord.score = 0;
      
      lB.reportGameResults();
      if (droneWin) {
         lB.reportWithoutSubmission();
      } else {
         // Send a result to the leaderboard for each human player. Build leaderboard report at the end.
         lB.submitScoresThenReport();
      }
      
      // Open up the multi-player panel so you can see the leader-board report.
      if ( ! gW.dC.multiplayer.checked) $("#chkMultiplayer").trigger("click");
   }
   
   function reportWin( winTime_s) {
      let winnerNames = m_sides[ m_winnerSide];
      let winner = (winnerNames.length == 1) ? gW.clients[ winnerNames[0]] : null;
      let timeString = "\\   time = " + winTime_s.toFixed(2) + "s";
      
      let summaryString;
      if (winnerNames.length == 0) {
         summaryString = "The " + m_winnerSide + " side wins";
      } else if (winnerNames.every( isNPC)) {
         summaryString = ((winnerNames.length > 1) ? "The drones win" : "Computer wins") + " (oh man, that's not good)";
      } else if (winner) {
         summaryString = "" + winner.nameString() + " wins" + 
                         "\\   color = " + winner.color + timeString;
      } else {
         summaryString = "The humans win" + timeString;
      }
      
      gW.messages['help'].resetMessage();
      gW.messages['win'].newMessageSeries({
         1:{'tL_s':2.0, 'message':"The log is past the " + m_winnerSide + " end line..."},
         2:{'tL_s':2.5, 'message':"...so that's a win!"},
         3:{'tL_s':5.0, 'message': summaryString},
         4:{'tL_s':3.0, 'message':"Use the \"[base,yellow]8[base]\" key to play again."}
      });
   }
   
   // Note that this gets called every frame.
   function updateGame() {
      if (( ! m_log) || m_log.deleted) return;
      
      m_gameTimer_s += gW.getDeltaT_s();
      
      if (m_testMode_mirrorHost) mirrorHostKeys();
      
      if (( ! m_jetsEnabled) && (m_gameTimer_s >= m_jetStartDelay_s)) {
         m_jetsEnabled = true;
         setHumanJetsOff( false);
         if ( ! m_gameOver) gW.messages['help'].newMessage("Jets are now [base,yellow]enabled[base].", 3.0);
      }
      
      // Sleeping drones don't run thinkForDrone. So stop their pulling and shooting here.
      if (pP.getNpcSleep()) {
         cT.Client.applyToAll( client => {
            if (client.puck && isNPC( client.name)) {
               turnOffDroneJet( client.puck);
               client.key_i = "U";
            }
         });
      }
      
      if (m_gameOver) return;
      
      let log_x_m = m_log.position_2d_m.x;
      if (log_x_m < m_endLine_x_m.left) {
         m_winnerSide = 'left';
      } else if (log_x_m > m_endLine_x_m.right) {
         m_winnerSide = 'right';
      }
      
      if (m_winnerSide) {
         m_gameOver = true;
         gW.messages['score'].newMessage("", 0.0);
         reportWin( m_gameTimer_s);
         reportToLeaderBoard( m_gameTimer_s);
         
      } else {
         let offset_m = log_x_m - m_logStart_x_m;
         let direction = (offset_m < 0) ? "left" : "right";
         gW.messages['score'].newMessage("time: [base,white]" + m_gameTimer_s.toFixed(2) + "[base] s   log: [base,white]" + Math.abs( offset_m).toFixed(2) + "[base] m " + direction + 
                                         "   (" + m_endLineOffset_m.toFixed(2) + " m to win)", 0.2);
      }
   }
   
   // This replaces pP.thinkForNPC, in the game loop, for this game.
   function thinkForDrone( client, deltaT_s) {
      let puck = client.puck;
      let gun = puck.gun;
      let side = (m_log) ? sideOfClient( client.name) : null;
      let target = (side) ? targetForDrone( client.name, side) : null;
      
      if (m_gameOver || ( ! side)) {
         gun.scanning = true;
         gun.rayBody = null;
         client.key_i = "U";
         client.key_space = "U";
         turnOffDroneJet( puck);
         return;
      }
      
      // If the other side is getting close to a win, stop targeting them (for the rest of the game).
      let direction = (side == 'left') ? -1 : +1;
      let lossFraction = -direction * (m_log.position_2d_m.x - m_logStart_x_m) / m_endLineOffset_m;
      if ((lossFraction >= m_aimAsideTrigger_fraction) && ( ! m_aimAside)) {
         m_aimAside = true;
         gW.messages['help'].newMessage("The drones have a new strategy: [base,yellow]shooting past you[base] (not at you).", 4.0);
      }
      
      // Give the gun a target, as if a ray cast had found it.
      if (m_aimAside) {
         // Shoot past the other team, toward their end. Bullets that miss carry their momentum away, so the recoil helps pull the log.
         // Each drone shoots on its own side of the horizontal, so the bullet streams don't cross. A middle drone alternates, above and below.
         // (The fan is filled from the bottom up, so position in the team list gives the drone's place in the fan.)
         let fanPosition = m_sides[ side].indexOf( client.name) - (m_sides[ side].length - 1)/2;
         let asideSign = Math.sign( fanPosition);
         if (asideSign == 0) {
            // A cannibalizing puck is out of ammo when it has shrunk to the minimum size (see fireBullet in puckPopper.js).
            let outOfAmmo = puck.cannibalize && (puck.radius_px < cP.Puck.minRadius_px);
            // The middle drone switches between up and down at the start of each burst (the cooling timer is zero then).
            if ( ! client.tL_asideSign) {
               client.tL_asideSign = +1;
            } else if ((client.NPC_guncooling_timer_s == 0.0) && ( ! outOfAmmo)) {
               client.tL_asideSign = -client.tL_asideSign;
            }
            asideSign = client.tL_asideSign;
         }
         let aside_deg = asideSign * m_aimAside_deg;
         gun.rayBody = null;
         gun.angleToFoundPuck = (side == 'left') ? aside_deg : (180 - aside_deg);
         gun.scanning = false;
         
      } else if (target) {
         gun.rayBody = target;
         gun.angleToFoundPuck = target.position_2d_m.subtract( puck.position_2d_m).get_angle();
         gun.scanning = false;
         // Point the gun at the target before any shooting. The target leading in thinkForNPC adjusts this, but 
         // skips the adjustment when its result is exactly zero degrees (e.g. at the start, with everything at rest and in line).
         gun.setTubeAngle( gun.angleToFoundPuck);
      } else {
         // No one to shoot at. So shoot straight ahead, toward the other end (thinkForNPC aims the gun at angleToFoundPuck if there's no rayBody).
         gun.rayBody = null;
         gun.angleToFoundPuck = (side == 'left') ? 0 : 180;
         gun.scanning = false;
      }
      
      // There is no navigation track here. So don't let the pin timer run out.
      client.NPC_pin_timer_s = 0.0;
      
      // The first bullet stream runs until the gun-cooling timer makes its first return to zero.
      let streamUnderway = (client.NPC_guncooling_timer_s > 0.0);
      
      // shield, target leading, and bullet bursts
      pP.thinkForNPC( client, deltaT_s);
      
      if (streamUnderway && (client.NPC_guncooling_timer_s == 0.0)) client.tL_firstStreamDone = true;
      // Nudge the aim, off the center of the target, for the first stream. (The gun fires, in its update, after this.)
      if (target && ( ! m_aimAside) && ( ! client.tL_firstStreamDone)) gun.rotateTube( m_firstStreamOffset_deg);
      
      if ( ! m_jetsEnabled) {
         turnOffDroneJet( puck);
         return;
      }
      
      // Always pull horizontally, toward this drone's end line.
      puck.disableJet = false;
      puck.jet_force_2d_N = new wS.Vec2D( direction * m_droneThrottle * puck.jet.jet_force_N, 0.0);
      puck.jet.rotateJetAndScaleFlameToThis( puck.jet_force_2d_N.scaleBy(-1));
   }
   
   function drawField( drawingContext) {
      if (( ! m_log) || m_log.deleted) return;
      
      let height_m = wS.meters_from_px( gW.get_hostCanvasWH().height);
      
      for (let side of ['left','right']) {
         let client = gW.clients[ m_sides[ side][0]];
         let color = (client) ? client.color : 'white';
         let top_2d_px    = wS.screenFromWorld( new wS.Vec2D( m_endLine_x_m[ side], height_m - m_endLineMargin_m));
         let bottom_2d_px = wS.screenFromWorld( new wS.Vec2D( m_endLine_x_m[ side], m_endLineMargin_m));
         dF.drawLine( drawingContext, top_2d_px, bottom_2d_px, {'width_px':3, 'color':color, 'dashArray':[10]});
      }
   }
   
   // Mark the center of the log (the point that must cross an end line). Call this after the pucks are drawn.
   function drawFlag( drawingContext) {
      if (( ! m_log) || m_log.deleted) return;
      
      dF.drawCircle( drawingContext, wS.screenFromWorld( m_log.position_2d_m), {'borderColor':'white', 'borderWidth_px':2, 'fillColor':'red', 'radius_px':8});
   }
   
   // see comments before the "return" section of gwModule.js
   return {
      // Objects
      
      // Variables
      'setTestMode_mirrorHost': function( val) { m_testMode_mirrorHost = val; },
      'getTestMode_mirrorHost': function() { return m_testMode_mirrorHost; },
      
      // Methods
      'initializeModule': initializeModule,
      
      'initializeGame': initializeGame,
      'updateGame': updateGame,
      'thinkForDrone': thinkForDrone,
      'drawField': drawField,
      'drawFlag': drawFlag
   };

})();
